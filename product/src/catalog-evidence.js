import { createHash } from 'node:crypto';
import { canonicalJson } from './hash.js';

// Offline evidence only. None of these profiles replace toolHash or surfaceHash.
// Editors' draft and vectors: alexar76/mcp-tool-set-digest@13046f6, §§3–10.
// The optional SHA-384 extension follows HU-AEGIS v1.0 at Viveka_Web@ef83872.
// Its extras array differs from §8, so it has a separate, explicit profile.
const standard = 'mcp-tool-set-digest/1';
const aegis = 'HU-AEGIS-MCP-SUPPLY-CHAIN-SENTINEL/v1.0';
const report = 'rugsnare.report-sections/1';
const maxSections = 4096;
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string' && !/[\ud800-\udfff]/u.test(x);
const hash = x => 'sha256-' + createHash('sha256').update(canonicalJson(x)).digest('base64');
const hex384 = x => typeof x === 'string' && /^[a-f0-9]{96}$/.test(x);

function reject(code, detail) {
  throw Object.assign(new TypeError(code + ': ' + detail), { code });
}

// Only decoded JSON data. Inspect descriptors before reading values so getters,
// sparse arrays, symbols and hidden state cannot silently change the transcript.
function keys(value) {
  const array = Array.isArray(value);
  const proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null)
    reject('INVALID-JSON', 'expected a plain object or array');
  const names = Reflect.ownKeys(value);
  if (array && names.pop() !== 'length') reject('INVALID-JSON', 'unexpected array properties');
  if (array && names.length !== value.length) reject('INVALID-JSON', 'sparse array');
  for (const [i, name] of names.entries()) {
    const d = Object.getOwnPropertyDescriptor(value, name);
    if (typeof name !== 'string' || (array && name !== String(i)) || !d.enumerable || !Object.hasOwn(d, 'value'))
      reject('INVALID-JSON', 'expected enumerable JSON data');
  }
  return names;
}

function validate(value, integersOnly = false) {
  const seen = new Set();
  let visits = 0;
  let error;
  function walk(x, level) {
    if (++visits > 1_000_000) reject('INPUT-LIMIT', 'too many JSON values');
    if (x === null || typeof x === 'boolean') return;
    if (typeof x === 'string') {
      if (!text(x)) error = 'TSD-TEXT';
      return;
    }
    if (typeof x === 'number') {
      if (!Number.isFinite(x) || (integersOnly && !Number.isSafeInteger(x))) error = 'TSD-NUMBER';
      return;
    }
    if (typeof x !== 'object' || seen.has(x)) reject('INVALID-JSON', 'invalid or cyclic value');
    if (level > 512) reject('TSD-DEPTH', 'JSON nesting exceeds 512 levels');
    seen.add(x);
    for (const key of keys(x)) {
      if (!text(key)) error = 'TSD-TEXT';
      walk(x[key], level + 1);
    }
    seen.delete(x);
  }
  walk(value, 1);
  if (error) reject(error, 'unsupported string or number in this profile');
}

function rowsOf(input, strict = false, pinning = false) {
  let list = input;
  for (let i = 0; i < 2 && record(list); i++) {
    keys(list);
    if (Object.hasOwn(list, 'nextCursor')) reject('TSD-PAGE', 'supply the complete catalog');
    if (pinning) {
      const flags = [list];
      if (record(list._meta)) {
        keys(list._meta);
        const status = list._meta['app.1mcp/capability-pagination'];
        if (record(status)) {
          keys(status);
          flags.push(status);
        }
      }
      if (flags.some(x => x.partial === true || x.complete === false || x.incomplete === true || x.truncated === true))
        reject('TSD-PAGE', 'cannot pin a partial catalog');
    }
    if (Object.hasOwn(list, 'tools') && Object.hasOwn(list, 'result')) reject('TSD-TOOL', 'ambiguous wrapper');
    if (Object.hasOwn(list, 'tools')) {
      list = list.tools;
      break;
    }
    if (i || !Object.hasOwn(list, 'result')) reject('TSD-TOOL', 'missing tools array');
    list = list.result;
    if (!record(list)) reject('TSD-TOOL', 'missing result object');
  }
  if (!Array.isArray(list)) reject('TSD-TOOL', 'expected a tools array');
  keys(list);
  return list.map(tool => {
    if (!record(tool)) reject('TSD-TOOL', 'expected tool objects');
    keys(tool);
    const { name, description, inputSchema, outputSchema, ...extras } = tool;
    if (!Object.hasOwn(tool, 'name') || typeof name !== 'string' || !name)
      reject('TSD-TOOL', 'expected a non-empty tool name');
    if (strict && (!name.trim() || typeof description !== 'string' || !record(inputSchema) ||
        (Object.hasOwn(tool, 'outputSchema') && !record(outputSchema))))
      reject('TSD-TOOL', 'AEGIS requires description and object schemas');
    const contract = { name, description: typeof description === 'string' ? description : '',
      inputSchema: record(inputSchema) ? inputSchema : {} };
    if (record(outputSchema)) contract.outputSchema = outputSchema;
    return { contract, extras };
  }).sort((a, b) => a.contract.name < b.contract.name ? -1 : a.contract.name > b.contract.name ? 1 : 0);
}

function contractDigest(rows, strict = false) {
  const contracts = rows.map(r => r.contract);
  validate(contracts, strict);
  // Only the standalone comparison API can have repeated names.
  if (contracts.some((c, i) => i && c.name === contracts[i - 1].name))
    contracts.sort((a, b) => a.name === b.name
      ? Buffer.compare(Buffer.from(canonicalJson(a)), Buffer.from(canonicalJson(b)))
      : a.name < b.name ? -1 : 1);
  return hash(contracts);
}

function extrasDigest(rows) {
  const entries = rows.filter(r => Object.keys(r.extras).length).map(r => [r.contract.name, r.extras]);
  if (!entries.length) return null;
  const tools = Object.fromEntries(entries);
  if (Object.keys(tools).length !== entries.length) reject('TSD-NAME', 'ambiguous extras for duplicate names');
  validate(tools); // §12 counts the original tools array as level 1.
  return hash({ tools });
}

// §10 comparison API keeps a valid component if the other is uncomputable.
// An error is distinct from a verified absence of extras ({ digest: null }).
export function digestComponents(input) {
  function attempt(fn) {
    try { return { digest: fn() }; }
    catch (e) {
      if (!e.code?.startsWith('TSD-')) throw e;
      return { error: e.code };
    }
  }
  let rows;
  const contract = attempt(() => {
    rows = rowsOf(input);
    return contractDigest(rows);
  });
  return { contract, extras: rows ? attempt(() => extrasDigest(rows)) : { ...contract } };
}

// A map of individual pins requires unique names. Reject partial coverage.
function catalog(input, strict) {
  const rows = rowsOf(input, strict, true);
  if (rows.some((r, i) => i && r.contract.name === rows[i - 1].contract.name))
    reject('TSD-NAME', 'individual pins require unique tool names');
  const contract = contractDigest(rows, strict);
  const ext = rows.map(r => ({ name: r.contract.name, ...r.extras }));
  let extras;
  if (strict) {
    validate(ext, true);
    extras = hash(ext);
  } else extras = extrasDigest(rows);
  const pins = rows.map((r, i) => [r.contract.name, createHash('sha384')
    .update('HU-MTL1-PIN-v1\0').update(canonicalJson({ contract: r.contract, extras: ext[i] })).digest('hex')]);
  return { spec: strict ? aegis : standard, count: rows.length, contract, extras,
    tool_pins_sha384: Object.fromEntries(pins) };
}

export const digestCatalog = input => catalog(input, false);
export const digestAegisCatalog = input => catalog(input, true);

// RFC 6962 tree shape and leaf/node domain separation, using SHA-384.
// Bind the named payload, position and tree size. A proof never embeds its
// trust anchor. Obtain the expected root independently of the untrusted proof.
const split = n => 2 ** Math.floor(Math.log2(n - 1));
const combine = (l, r) => createHash('sha384').update(Buffer.of(1))
  .update(l, 'hex').update(r, 'hex').digest('hex');
const leaf = ({ spec, count, index, name, value }) => createHash('sha384').update(Buffer.of(0))
  .update(canonicalJson({ spec, count, index, name, value })).digest('hex');
const validName = name => text(name) && name.trim().length > 0;

export function sealReport(sections) {
  if (!record(sections)) reject('REPORT', 'expected an object of named sections');
  const names = Object.keys(sections);
  const count = names.length;
  if (count > maxSections) reject('REPORT', 'at most 4096 sections');
  validate(sections);
  names.sort();
  if (!count || !names.every(validName)) reject('REPORT', 'expected nonempty section names');
  const proofs = names.map((name, index) => ({ spec: report, count, index, name,
    value: JSON.parse(canonicalJson(sections[name])), siblings: [] }));
  function build(at, n) {
    if (n === 1) return leaf(proofs[at]);
    const k = split(n);
    const left = build(at, k);
    const right = build(at + k, n - k);
    for (let i = 0; i < n; i++) proofs[at + i].siblings.push(i < k ? right : left);
    return combine(left, right);
  }
  const root = build(0, count);
  return { spec: report, count, root, proofs: Object.fromEntries(proofs.map(p => [p.name, p])) };
}

export function verifySection(proof, trustedRoot) {
  try {
    if (!hex384(trustedRoot) || !record(proof) || keys(proof).length !== 6 ||
        !['spec', 'count', 'index', 'name', 'value', 'siblings'].every(k => Object.hasOwn(proof, k))) return false;
    const { spec, count, index, name, value, siblings } = proof;
    if (spec !== report || !validName(name) || !Number.isInteger(count) || count < 1 || count > maxSections ||
        !Number.isInteger(index) || index < 0 || index >= count || Object.is(index, -0) ||
        !Array.isArray(siblings) || siblings.length > Math.log2(maxSections)) return false;
    keys(siblings);
    if (!siblings.every(hex384)) return false;
    validate(value);
    let at = 0;
    function rebuild(i, n) {
      if (n === 1) return leaf(proof);
      const k = split(n);
      const left = i < k;
      const child = left ? rebuild(i, k) : rebuild(i - k, n - k);
      const sibling = siblings[at++];
      if (!sibling) reject('REPORT', 'missing sibling');
      return left ? combine(child, sibling) : combine(sibling, child);
    }
    return rebuild(index, count) === trustedRoot && at === siblings.length;
  } catch { return false; }
}

export function extractSection(seal, name) {
  const proof = seal?.proofs && Object.hasOwn(seal.proofs, name) && seal.proofs[name];
  if (!proof || seal.spec !== report || proof.name !== name || proof.count !== seal.count ||
      !verifySection(proof, seal.root)) reject('REPORT', 'missing or inconsistent section');
  return JSON.parse(canonicalJson(proof));
}
