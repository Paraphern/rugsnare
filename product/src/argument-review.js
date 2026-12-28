import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalJson, outputHash, schemaHash, toolHash } from './hash.js';
import { compareExamples } from './impact.js';
import { pinsPath, policyVersionFor, sourceRoute } from './pins.js';
import { keyFingerprint, loadPrivateKey, pinsPubPath, readVerifiedPins, verifyPinsFile } from './receipts.js';
import { readPolicyFile } from './revocations.js';
import { logEvent } from './events.js';
import { rpcError } from './diagnostics.js';

const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const own = (o,k) => o != null && Object.hasOwn(o,k);
const plainNumber = x => Number.isFinite(x) && (!Number.isInteger(x) || Number.isSafeInteger(x));
const scalar = x => x === null || typeof x === 'string' || typeof x === 'boolean' || plainNumber(x);
const unique = xs => Array.isArray(xs) && xs.length <= 256 && new Set(xs).size === xs.length;
const types = new Set(['array','object','string','number','integer','boolean','null']);
const dialects = new Set(['https://json-schema.org/draft/2020-12/schema','http://json-schema.org/draft-07/schema#']);

// Preflight every branch, including optional fields absent from this example.
// The offline checker may legitimately skip unused branches when sampling.
export function supportedSchema(schema) {
  let left = 1024;
  function walk(s, depth) {
    if (depth > 24 || --left < 0) return false;
    if (typeof s === 'boolean') return true;
    if (!record(s)) return false;
    for (const [k,v] of Object.entries(s)) {
      switch (k) {
        case '$schema': if (depth || !dialects.has(v)) return false; break;
        case 'type': {
          const values = Array.isArray(v) ? v : [v];
          if (!unique(values) || !values.length || !values.every(x => types.has(x))) return false;
          break;
        }
        case 'properties':
          if (!record(v) || !Object.values(v).every(child => walk(child, depth + 1))) return false;
          break;
        case 'required': if (!unique(v) || !v.every(x => typeof x === 'string')) return false; break;
        case 'items': case 'additionalProperties': if (!walk(v, depth + 1)) return false; break;
        case 'enum': if (!unique(v) || !v.length || !v.every(scalar)) return false; break;
        case 'const': if (!scalar(v)) return false; break;
        case 'minimum': case 'maximum': case 'exclusiveMinimum': case 'exclusiveMaximum':
          if (!plainNumber(v)) return false;
          break;
        case 'minLength': case 'maxLength': case 'minItems': case 'maxItems':
          if (!Number.isSafeInteger(v) || v < 0) return false;
          break;
        case 'description': case 'title': if (typeof v !== 'string') return false; break;
        default: return false;
      }
    }
    return true;
  }
  return record(schema) && walk(schema, 0);
}

function bounded(value) {
  let left = 8192;
  function walk(v, depth) {
    if (depth > 32 || --left < 0) return false;
    if (scalar(v)) return true;
    if (!record(v) && !Array.isArray(v)) return false;
    return Object.values(v).every(x => walk(x, depth + 1));
  }
  return walk(value, 0);
}

export function valueVerdict(schema, value) {
  if (!supportedSchema(schema) || !bounded(value)) return 'unknown';
  const catalog = { tools: [{ name: 'probe', outputSchema: schema }] };
  return compareExamples(catalog, catalog, [{ id: '1', tool: 'probe', response: value }])[0].current;
}

export function compareArguments(before, after, args) {
  const valid = record(args) && typeof before?.name === 'string' && before.name && before.name === after?.name;
  const previous = valid ? valueVerdict(before.inputSchema, args) : 'unknown';
  const current = valid ? valueVerdict(after.inputSchema, args) : 'unknown';
  const decision = previous === 'unknown' || current === 'unknown' ? 'unknown'
    : previous === 'accepted' ? (current === 'accepted' ? 'shared' : 'old-only')
    : current === 'accepted' ? 'new-only' : 'neither';
  return { previous, current, decision };
}

export function validateArgumentMode(value = 'off') {
  if (['off','shadow','verified-read'].includes(value)) return value;
  throw new Error('Invalid argument mode. Select off, shadow or verified-read.');
}

const digest = value => crypto.createHash('sha256').update(canonicalJson(value)).digest('hex');
const same = (a,b) => canonicalJson(a) === canonicalJson(b);
const file = cwd => path.join(cwd,'.rugsnare','argument-reviews.json');
const signed = entries => Buffer.from('RugSnare read-only argument reviews v1\n' + canonicalJson(entries));
const invalid = 'Argument reviews need a current signed pin store, matching endpoint and operator-signed review.';
const nameOk = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(s);

// One existing string enum can gain values. No prose, defaults, outputs,
// annotations, other keywords or sibling fields can change with it.
function eligible(before, after) {
  const old = before?.inputSchema, live = after?.inputSchema;
  if (!old || !live || old.type !== 'object' || !supportedSchema(old) || !supportedSchema(live) ||
      (own(before,'description') && typeof before.description !== 'string') ||
      (own(before,'outputSchema') && !record(before.outputSchema)) ||
      (own(before,'icons') && !Array.isArray(before.icons)) ||
      (own(before,'annotations') && (!record(before.annotations) ||
        Object.entries(before.annotations).some(([k,v]) => k === 'title' ? typeof v !== 'string'
          : !['readOnlyHint','destructiveHint','openWorldHint','idempotentHint'].includes(k) || typeof v !== 'boolean'))) ||
      (own(before,'_meta') && (!record(before._meta) || !sourceRoute(before))) ||
      Object.keys(before).some(k => !['name','description','inputSchema','annotations','outputSchema','icons','_meta'].includes(k)) ||
      !record(old.properties) || !record(live.properties) || !bounded(before) || !bounded(after) ||
      !same(before, { ...after, inputSchema: old })) return false;
  const changed = Object.keys(old.properties).filter(k => !same(old.properties[k], live.properties[k]));
  if (changed.length !== 1) return false;
  const key = changed[0], a = old.properties[key], b = live.properties[key];
  if (!own(live.properties,key) || a?.type !== 'string' || !a.enum || !b?.enum ||
      !a.enum.every(x => typeof x === 'string' && b.enum.includes(x)) ||
      !b.enum.every(x => typeof x === 'string') || b.enum.length <= a.enum.length) return false;
  return same(live, { ...old, properties: { ...old.properties, [key]: { ...a, enum: b.enum } } });
}

function trust(cwd, server, endpoint) {
  const { bytes, verdict, pins } = readVerifiedPins(cwd);
  if (verdict.status !== 'ok') throw new Error(invalid);
  const pem = fs.readFileSync(verdict.keySource === 'committed' ? pinsPubPath(cwd)
    : path.join(cwd,'.rugsnare','keys','ed25519.pub.pem'));
  const sp = own(pins.servers,server) && pins.servers[server];
  const cmd = sp?.cmd;
  const known = typeof cmd?.url === 'string' && cmd.url ||
    typeof cmd?.command === 'string' && cmd.command && Array.isArray(cmd.args) &&
    cmd.args.every(arg => typeof arg === 'string');
  if (keyFingerprint(pem) !== verdict.fingerprint || pins.policyVersion !== policyVersionFor()
      || !known || (endpoint !== undefined && !same(cmd,endpoint))) throw new Error(invalid);
  return { sp, key: crypto.createPublicKey(pem), bytes, fingerprint:verdict.fingerprint };
}

function readStore(text, key) {
  if (text === null) return [];
  try {
    const { version, entries, signature } = JSON.parse(text);
    if (version === 1 && Array.isArray(entries) && typeof signature === 'string'
      && /^[a-f0-9]{128}$/.test(signature)
      && crypto.verify(null, signed(entries), key, Buffer.from(signature,'hex'))) return entries;
  } catch { /* No fallback from a malformed signed file. */ }
  throw new Error(invalid);
}

function matches(pin, tool) {
  return pin?.approved === true && toolHash(tool) === pin.hash && schemaHash(tool) === pin.schemaHash &&
    same(tool.inputSchema,pin.inputSchema) && outputHash(tool) === pin.outputHash &&
    same(tool.outputSchema ?? null,pin.outputSchema ?? null) &&
    own(pin,'annotations') && same(tool.annotations ?? null,pin.annotations) &&
    (!own(tool._meta,'app.1mcp/route') || sourceRoute(tool)) && same(sourceRoute(tool), pin.route);
}

export function approveArgumentReview({cwd=process.cwd(),server,tool,before,after,readOnly,accessProfile=null,endpoint}) {
  if (readOnly !== true || !nameOk(server) || !nameOk(tool) || (accessProfile !== null && !nameOk(accessProfile)) ||
      before?.name !== tool || !eligible(before,after) || before.annotations?.readOnlyHint === false ||
      before.annotations?.destructiveHint === true) {
    throw new Error('A read-only review requires one widened string enum and otherwise identical descriptors.');
  }
  const { sp, key } = trust(cwd,server,endpoint);
  const pin = own(sp.tools,tool) && sp.tools[tool];
  if (!matches(pin,before)) throw new Error(invalid);
  const row = { server, tool, accessProfile, contract: digest([sp.cmd,pin,policyVersionFor()]),
    beforeHash: digest(before), afterHash: digest(after) };
  const dest = file(cwd), lock = dest + '.lock';
  const temp = dest + '.' + crypto.randomUUID();
  fs.writeFileSync(lock,'',{flag:'wx',mode:0o600});
  try {
    const entries = readStore(readPolicyFile(dest,true),key).filter(r =>
      r.server !== server || r.tool !== tool || r.accessProfile !== accessProfile);
    entries.push(row);
    const signature = crypto.sign(null,signed(entries),loadPrivateKey(cwd)).toString('hex');
    const text = JSON.stringify({ version:1, entries, signature },null,2) + '\n';
    if (Buffer.byteLength(text) > 1024*1024) throw new Error('Argument review store exceeds 1 MiB.');
    readStore(text,key);
    fs.writeFileSync(temp,text,{flag:'wx',mode:0o600});
    fs.renameSync(temp,dest);
    return row;
  } finally {
    fs.rmSync(temp,{force:true});
    fs.rmSync(lock,{force:true});
  }
}

export function prepareArgumentReview({cwd=process.cwd(),server,mode,argumentMode,pins,transport,endpoint,
  accessProfile=null,allowUnsignedPins=false}) {
  const setting = validateArgumentMode(argumentMode);
  if (setting === 'off') return { prepare: tools => tools, invalidate() {}, observe() {}, check: () => null };
  const verified = setting === 'verified-read';
  const sp = own(pins?.servers,server) && pins.servers[server];
  const grants = new Map(), pairs = new Map();
  let store, baseline, signer, stale = false;
  if (verified) {
    if (mode !== 'enforce' || allowUnsignedPins || !endpoint) throw new Error(invalid);
    const trusted = trust(cwd,server,endpoint);
    if (!same(sp,trusted.sp)) throw new Error(invalid);
    baseline = trusted.bytes;
    signer = trusted.fingerprint;
    store = readPolicyFile(file(cwd),true);
    for (const row of readStore(store,trusted.key)) {
      if (row.server !== server || row.accessProfile !== accessProfile) continue;
      const pin = own(sp.tools,row.tool) && sp.tools[row.tool];
      if (!pin?.approved || row.contract !== digest([sp.cmd,pin,policyVersionFor()]) || grants.has(row.tool)) {
        throw new Error(invalid);
      }
      grants.set(row.tool,row);
    }
    if (!grants.size) throw new Error(invalid);
  }

  function invalidate() { pairs.clear(); }
  function prepare(tools) {
    invalidate();
    if (!Array.isArray(tools) || tools.length > 10000 ||
        new Set(tools.map(t => t?.name)).size !== tools.length) return tools;
    return tools.map(live => {
      const tool = live?.name;
      const pin = own(sp?.tools,tool) && sp.tools[tool];
      if (!pin?.approved) return live;
      const before = { ...live, inputSchema: pin.inputSchema };
      if (!verified) {
        pairs.set(tool,{before,live});
        return live;
      }
      const row = grants.get(tool);
      if (!row || stale || !bounded(live) || digest(before) !== row.beforeHash || !matches(pin,before)) return live;
      const hash = digest(live);
      if (hash !== row.beforeHash && (hash !== row.afterHash || !eligible(before,live))) return live;
      // Do not share mutable schemas with the catalog returned to the caller.
      pairs.set(tool,structuredClone({before,live}));
      if (hash === row.beforeHash) return live;
      logEvent({kind:'argument-review',server,tool,transport,phase:'catalog',argumentMode:setting,
        beforeHash:row.beforeHash,afterHash:row.afterHash},cwd);
      return structuredClone(before);
    });
  }

  function evaluate(msg,phase) {
    const tool = msg.params?.name;
    const pair = pairs.get(tool);
    const args = own(msg.params,'arguments') ? msg.params.arguments : {};
    const result = compareArguments(pair?.before,pair?.live,args);
    logEvent({kind:'argument-review',server,tool,transport,phase,argumentMode:setting,...result},cwd);
    return result;
  }

  function observe(msg) {
    if (!verified && msg?.method === 'tools/call') evaluate(msg,'client');
  }

  function check(msg, issued, applied) {
    if (msg?.method !== 'tools/call') return null;
    if (!verified) { evaluate(msg,'dispatch'); return null; }
    if (!grants.has(msg.params?.name)) return null;
    if (issued !== applied) return rpcError('catalog-refreshing');
    if (!pairs.has(msg.params.name)) return rpcError('catalog-unavailable',{
      message:'No complete catalog confirms this reviewed descriptor.',
      action:'Refresh the entire catalog and review the current definition.',
    });
    try {
      const stat = fs.lstatSync(pinsPath(cwd));
      const verdict = verifyPinsFile(cwd,{bytes:baseline});
      if (verdict.status !== 'ok' || verdict.fingerprint !== signer || readPolicyFile(file(cwd)) !== store ||
          !stat.isFile() || stat.size !== baseline.length || !fs.readFileSync(pinsPath(cwd)).equals(baseline)) stale = true;
    } catch { stale = true; }
    if (stale) return rpcError('contract-changed',{message:'Argument review state changed. Verify the signed files and restart.'});
    const { decision } = evaluate(msg,'dispatch');
    if (decision === 'shared') return null;
    return rpcError('contract-changed',{message: decision === 'new-only'
      ? 'This input is only accepted by the new schema. Review its new values before use.'
      : 'The approved and current schemas do not both confirm this input.'});
  }
  return { prepare, invalidate, observe, check };
}
