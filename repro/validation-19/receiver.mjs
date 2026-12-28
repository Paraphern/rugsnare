// Feed static catalogs to a real stdio proxy over memory streams. No packages run.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { isDeepStrictEqual as same } from 'node:util';
import { createProxy } from '../../product/src/proxy.js';
import { ensureServer, savePins, pinTool, pinsPath } from '../../product/src/pins.js';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../../product/src/receipts.js';
import { approveArgumentReview, compareArguments, supportedSchema } from '../../product/src/argument-review.js';
import { canonicalJson, toolHash } from '../../product/src/hash.js';
import { generateExamples } from '../../product/src/impact.js';
import { readEvents } from '../../product/src/events.js';
import { validToolPage } from '../../product/src/tool-pages.js';

const root = process.argv[2];
if (!root) throw new Error('Provide the export-atr727 directory.');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function load(path, digest) {
  const bytes = readFileSync(join(root, path));
  assert.equal(sha(bytes), digest, path);
  return JSON.parse(bytes);
}
const manifest = load('manifest.json','59f353c5df1745f823c5b8e1b99b5bbe5fdb3fa97906064d907d827eaae13b95');
const data = new Map(), packages = new Set();
for (const f of manifest.fixtures) {
  assert.match(f.file, /^fixtures\/[\w.-]+\/[\w.+-]+\.json$/);
  const pkg = f.file.split('/')[1];
  const page = load(f.file, f.sha256).result;
  assert.ok(validToolPage(page) && page.nextCursor == null && page.tools.length === f.labels.length);
  const tools = page.tools;
  assert.equal(new Set(tools.map(t => t.name)).size, tools.length);
  assert(!data.has(f.id));
  data.set(f.id,{ pkg, tools });
  packages.add(pkg);
}
const order = [...packages].sort((a,b) => sha('rs19-field-v1/'+a) < sha('rs19-field-v1/'+b) ? -1 : 1);
const evaluation = new Set(order.filter((_,i) => i%3 === 0));
assert.deepEqual([data.size, packages.size, evaluation.size],[270,33,11]);

// A structural screen only. Never infer read-only behavior from this shape.
function oneEnum(a,b) {
  const x = a.inputSchema, y = b.inputSchema;
  if (x.type !== 'object' || !same(a, {...b,inputSchema:x})) return false;
  return Object.entries(x.properties ?? {}).some(([k,p]) => {
    const next = y.properties?.[k]?.enum;
    return p?.type === 'string' && Array.isArray(p.enum) && p.enum.length > 0 &&
      Array.isArray(next) && next.length > p.enum.length && new Set(next).size === next.length &&
      next.every(v => typeof v === 'string') && p.enum.every(v => next.includes(v)) &&
      same(y,{...x,properties:{...x.properties,[k]:{...p,enum:next}}});
  });
}

const name = 'memory', endpoint = { command:'local-stream-fixture', args:[] };
const control = values => ({ name:'rs19_control', description:'Return a constant.',
  inputSchema:{ type:'object', properties:{ key:{type:'string',enum:values} }, required:['key'] } });
const unchanged = control(['a']);

// Keep the existing signature gate. A verified-read proxy needs a grant to
// start, so grant only a future synthetic variant that is never advertised.
function connect(cwd,argumentMode,upstream,stats) {
  const clientIn = new PassThrough();
  const server = { stdin:new PassThrough(), stdout:new PassThrough() };
  let pending, sequence = 0;
  server.stdin.on('data', bytes => {
    const reply = upstream(JSON.parse(bytes.toString()));
    queueMicrotask(() => server.stdout.write(JSON.stringify(reply)+'\n'));
  });
  const start = () => createProxy({ cwd, name, endpoint, mode:'enforce', config:{failMode:'closed'},
    argumentMode, cosmeticMode:'strict', streams:{ clientIn, server }, writeErr() {},
    writeOut(line) {
      const response = JSON.parse(line);
      assert.ok(pending);
      assert.equal(response.id,pending.id);
      clearTimeout(pending.timer);
      pending.ok(response);
      pending = null;
    } });
  if (argumentMode === 'verified-read') {
    assert.throws(start,/operator-signed review/);
    stats.unconfiguredRefusals++;
    approveArgumentReview({cwd,server:name,tool:unchanged.name,before:unchanged,
      after:control(['a','b']),readOnly:true,endpoint});
    const policy = JSON.parse(readFileSync(join(cwd,'.rugsnare','argument-reviews.json')));
    assert.deepEqual(policy.entries.map(r => [r.server,r.tool]),[[name,unchanged.name]]);
  }
  const proxy = start();
  return {
    rpc(method,params) {
      assert(!pending);
      const id = ++sequence;
      return new Promise((ok,fail) => {
        pending = { id, ok, timer:setTimeout(() => fail(new Error('Missing reply')),5000) };
        clientIn.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
      });
    },
    close() {
      proxy.onExit(0);
      for (const stream of [clientIn,server.stdin,server.stdout]) stream.destroy();
    }
  };
}

async function replay(before, after, probes, changed, argumentMode, stats) {
  const cwd = mkdtempSync(join(tmpdir(),'rs19-receiver-'));
  let connection;
  try {
    const pins = { version:1, servers:{} };
    const sp = ensureServer(pins,name,endpoint);
    for (const t of before) pinTool(sp,t,toolHash(t));
    savePins(pins,cwd);
    ensureKeys(cwd);
    assert.ok(signPinsFile(cwd));
    assert.equal(verifyPinsFile(cwd).status,'ok');
    const original = readFileSync(pinsPath(cwd));
    const received = [], catalogs = [before,after];
    connection = connect(cwd,argumentMode,({id,method,params}) => {
      if (method === 'tools/list') {
        assert.deepEqual(params,{});
        assert.ok(catalogs.length);
        stats.catalogRequests++;
        return { jsonrpc:'2.0',id,result:{ tools:catalogs.shift() } };
      }
      assert.equal(method,'tools/call');
      received.push({id,params});
      if (params.name === unchanged.name) stats.controlsReceived++;
      else stats.probesReceived++;
      return { jsonrpc:'2.0',id,result:{content:[{type:'text',text:'constant'}]} };
    },stats);
    const {rpc} = connection;
    const initial = await rpc('tools/list',{});
    assert.deepEqual(initial.result?.tools,before);
    const listed = await rpc('tools/list',{});
    assert.ok(listed.result?.tools, listed.error?.data?.reason);
    const visible = new Set(listed.result.tools.map(t => t.name));
    assert.deepEqual(listed.result.tools.filter(t => t.name === unchanged.name),[unchanged]);
    for (const tool of changed) assert(!visible.has(tool));
    assert.equal(catalogs.length,0);
    for (const probe of probes) {
      const reply = await rpc('tools/call',probe.params);
      stats.probesSubmitted++;
      assert.equal(reply.error?.data?.reason,'contract-changed');
      assert.equal(reply.error.data.outcome,'blocked');
      assert.equal(received.length,0);
      stats.blocked[probe.decision]++;
    }
    const params = {name:unchanged.name,arguments:{key:'a'}};
    const reply = await rpc('tools/call',params);
    assert.equal(reply.result?.content?.[0]?.text,'constant');
    assert.deepEqual(received,[{id:reply.id,params}]);
    const shadow = readEvents(cwd).filter(e => e.kind === 'argument-review' && e.phase === 'client');
    if (argumentMode === 'shadow') {
      assert.deepEqual(shadow.map(e => [e.tool,e.decision]),
        [...probes.map(p => [p.params.name,p.decision]),[unchanged.name,'shared']]);
      stats.shadowProbeMatches += probes.length;
    } else assert.equal(shadow.length,0);
    connection.close();
    connection = null;
    assert.equal(received.length,1);
    assert.deepEqual(readFileSync(pinsPath(cwd)),original);
    assert.equal(verifyPinsFile(cwd).status,'ok');
    stats.signedPairs++;
  } finally {
    connection?.close();
    rmSync(cwd,{recursive:true,force:true,maxRetries:3});
  }
}

const modes = ['off','shadow','verified-read'];
const profiles = Object.fromEntries(modes.map(mode => [mode,{
  signedPairs:0, unconfiguredRefusals:0, catalogRequests:0, probesSubmitted:0, probesReceived:0,
  controlsReceived:0, shadowProbeMatches:0,
  blocked:{shared:0,'old-only':0,'new-only':0,neither:0,unknown:0}
}]));
const counts = { packages:evaluation.size,pairs:0,duplicates:0,maxToolsIncludingControl:0,
  inputChanges:0, schemaOnly:0, oneStringEnumExpansion:0, supportedExpansions:0, noProbes:0, noKnownDecision:0 };
const seen = new Set(), represented = new Set();
for (const pair of manifest.pairs) {
  const before = data.get(pair.from), after = data.get(pair.to);
  assert.equal(before.pkg,after.pkg);
  if (!evaluation.has(before.pkg)) continue;
  const key = canonicalJson([pair.from,pair.to]);
  if (seen.has(key)) { counts.duplicates++; continue; }
  seen.add(key);
  represented.add(before.pkg);
  const old = [...before.tools,unchanged], live = [...after.tools,unchanged];
  for (const tools of [old,live]) {
    assert.equal(new Set(tools.map(t => t.name)).size,tools.length);
    assert.ok(tools.length <= 10000);
    counts.maxToolsIncludingControl = Math.max(counts.maxToolsIncludingControl,tools.length);
  }
  const prior = new Map(before.tools.map(t => [t.name,t]));
  const changed = new Set(), probes = [];
  for (const b of after.tools) {
    const a = prior.get(b.name);
    if (!a || same(a.inputSchema,b.inputSchema)) continue;
    assert.notEqual(toolHash(a),toolHash(b));
    changed.add(b.name);
    counts.inputChanges++;
    if (same({...a,inputSchema:b.inputSchema},b)) counts.schemaOnly++;
    if (oneEnum(a,b)) {
      counts.oneStringEnumExpansion++;
      if (supportedSchema(a.inputSchema) && supportedSchema(b.inputSchema)) counts.supportedExpansions++;
    }
    const examples = new Map();
    for (const t of [a,b]) for (const e of generateExamples({tools:[t]}).examples)
      examples.set(canonicalJson(e.arguments),e.arguments);
    if (!examples.size) counts.noProbes++;
    let known = false;
    for (const args of examples.values()) {
      const {decision} = compareArguments(a,b,args);
      if (decision !== 'unknown') known = true;
      probes.push({params:{name:b.name,arguments:args},decision});
    }
    if (!known) counts.noKnownDecision++;
  }
  for (const mode of modes) await replay(old,live,probes,changed,mode,profiles[mode]);
  counts.pairs++;
}
assert.deepEqual([represented.size,counts.pairs,counts.duplicates,counts.inputChanges,counts.schemaOnly,
  counts.noProbes,counts.noKnownDecision],[11,92,4,404,194,47,161]);
for (const mode of modes) {
  const p = profiles[mode];
  assert.deepEqual([p.catalogRequests,p.probesSubmitted,p.probesReceived],[184,3395,0]);
  assert.deepEqual([p.signedPairs,p.controlsReceived,p.unconfiguredRefusals,p.shadowProbeMatches],
    [92,92,mode === 'verified-read' ? 92 : 0,mode === 'shadow' ? 3395 : 0]);
  assert.deepEqual(p.blocked,{shared:1125,'old-only':230,'new-only':207,neither:0,unknown:1833});
}
console.log(JSON.stringify({counts,profiles},null,2));
