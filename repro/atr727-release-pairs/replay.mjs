// Offline replay of published tools/list captures. Only checked RugSnare modules are imported.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { isDeepStrictEqual as same } from 'node:util';

const [dataArg, outArg, sourceArg] = process.argv.slice(2);
if (!dataArg || !outArg) throw Error('Usage: node replay.mjs MCP_MANIFEST_DRIFT_20 OUTPUT_DIR [RUGSNARE_PRODUCT_DIR]');
const data = resolve(dataArg), out = resolve(outArg);
const product = sourceArg ? resolve(sourceArg) : fileURLToPath(new URL('../../product/', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function checked(file, sum) {
  const b = readFileSync(file);
  assert.equal(sha(b), sum, 'SHA-256 mismatch: ' + file);
  return b;
}
const code = {
  'package.json': 'c5dadcedc571b809cf701af4b6bb3b3601b892b2a6a5e3b6d244fc99ac3e20e3',
  'src/pins.js': 'c9ddd0836d905b338b0f73f92d76cdbdc0b8d58e02372d552fa2bf983bafa895',
  'src/hash.js': 'd55c0eb64c51141652740d65ebee5fb7a9301d4e54ecfba7f3115ca666b240f7',
  'src/version.js': '8a810a631c452a1a6768216e69179791f32121879bb6b1d82a5f75baccafe265',
  'src/jsonfile.js': 'a34a2590733fdf3c994de0b16ff7ae26fade38efcc116461cd6cae0c53965cca',
};
for (const [file, sum] of Object.entries(code)) checked(join(product, file), sum);
const { pinTool, compareTools, compareToolSnapshot, policyVersionFor } = await import(pathToFileURL(join(product, 'src/pins.js')));
const { toolHash } = await import(pathToFileURL(join(product, 'src/hash.js')));
assert.equal(policyVersionFor(), 'rugsnare-1.8.0');
const root = join(data, 'export-atr727');
const manifestHash = '59f353c5df1745f823c5b8e1b99b5bbe5fdb3fa97906064d907d827eaae13b95';
const manifest = JSON.parse(checked(join(root, 'manifest.json'), manifestHash));
const published = new Map();
for (const [arm, sum] of Object.entries({
  consecutive: '1b69790e6bd97731359a1e0a31a7c2848aec2fe7ea58278bc0d35f8d3fc43ac5',
  spanned: '6b34a9162bfc014a2c1aa36e55d6f1e98ec8f31b0c66e187880f26291ad186fd'
})) {
  const src = checked(join(data, 'results', 'arm-' + arm, 'per-transition.json'), sum);
  for (const record of JSON.parse(src)) {
    const id = arm + ':' + record.transition;
    assert(!published.has(id));
    published.set(id, record);
  }
}

function compare(before, after) {
  const baseline = { tools: Object.create(null) };
  for (const t of before) pinTool(baseline, t, toolHash(t));
  const result = compareToolSnapshot(baseline, after, toolHash);
  assert.deepEqual(result, compareTools(baseline, after, toolHash));
  return result;
}
const reverseKeys = v => Array.isArray(v) ? v.map(reverseKeys)
  : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).reverse().map(k => [k, reverseKeys(v[k])])) : v;
const fixtures = new Map();
let definitions = 0;
for (const f of manifest.fixtures) {
  assert.match(f.file, /^fixtures\/[\w.-]+\/[\w.+-]+\.json$/);
  const doc = JSON.parse(checked(join(root, f.file), f.sha256));
  assert.equal(doc.jsonrpc, '2.0');
  assert(doc.result.nextCursor == null);
  const tools = doc.result.tools, byName = new Map();
  assert(tools.length > 0);
  assert.equal(tools.length, f.labels.length);
  for (const [i,t] of tools.entries()) {
    assert(typeof t.name === 'string' && !byName.has(t.name));
    assert.deepEqual(f.labels[i], { index:i, tool:t.name, label:'benign' });
    byName.set(t.name, t);
  }
  assert(!fixtures.has(f.id));
  fixtures.set(f.id, { tools, byName, sha:f.sha256, server:f.file.split('/')[1] });
  definitions += tools.length;
  // Synthetic negative controls, separate from the author's pairs.
  for (const after of [tools, reverseKeys(tools)]) {
    const result = compare(tools, after);
    assert.equal(result.length, tools.length);
    assert(result.every(t => t.status === 'UNCHANGED'), f.id);
  }
}
assert.deepEqual([fixtures.size,definitions,manifest.pairs.length,published.size], [270,5824,260,260]);
const control = { name:'test', description:'a', inputSchema:{ type:'object' } };
for (const extra of [{description:'b'}, {annotations:{readOnlyHint:true}}, {outputSchema:{type:'object'}}, {icons:[{src:'example'}]}]) {
  const next = {...control,...extra};
  assert.equal(compare([control],[next])[0].status,'DRIFT');
  assert.equal(toolHash(control) === toolHash(next), !!(extra.annotations || extra.outputSchema));
}
// Post hoc, kept separate from all published RugSnare grades. Only follow
// schema-valued properties, items and combinators. Skip examples and defaults.
function normalizeNullable(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  const copy = {...schema};
  if (copy.properties) {
    copy.properties = Object.fromEntries(Object.entries(copy.properties)
      .map(([name,value])=>[name,normalizeNullable(value)]));
  }
  if (copy.items) copy.items = normalizeNullable(copy.items);
  for (const key of ['anyOf','allOf','oneOf']) {
    if (Array.isArray(copy[key])) copy[key]=copy[key].map(normalizeNullable);
  }
  const a = copy.anyOf;
  if (!('type' in copy) && Array.isArray(a) && a.length === 2 &&
      a.every(v=>v && typeof v === 'object' && same(Object.keys(v),['type'])) &&
      ['string','boolean','integer','number','array','object'].includes(a[0].type) &&
      a[1].type === 'null') {
    copy.type = [a[0].type,'null'];
    delete copy.anyOf;
  }
  return copy;
}
const rewrite = {anyOf:[{type:'boolean'},{type:'null'}]};
assert.deepEqual(normalizeNullable(rewrite),{type:['boolean','null']});
for (const other of [
  {anyOf:[{type:'string',minLength:1},{type:'null'}]},
  {anyOf:[{type:'integer'},{type:'number'}]},
  {type:'string', ...rewrite}, {default:rewrite}, {examples:[rewrite]}
]) assert.deepEqual(normalizeNullable(other),other);
const rewrites=[];
const count = (rows, pred) => rows.filter(pred).length;
const tags = ['BREAKING','LOOSENED','EXPANDED','MIRRORED','NOTATION','COSMETIC','ANNOTATION'];
const logs = [], rows = [], seen = new Map(), unique = [], pairIds = new Set();
const rawKeys = (x,y) => [...new Set([...Object.keys(x),...Object.keys(y)])].sort().filter(k => !same(x[k],y[k]));
for (const p of manifest.pairs) {
  const id = p.pair_id, prev = fixtures.get(p.from), next = fixtures.get(p.to);
  const ext = published.get(id);
  assert(ext && !pairIds.has(id));
  pairIds.add(id);
  assert.equal(p.label, 'benign');
  assert.equal(prev.server, next.server);
  assert.deepEqual([prev.server, p.from, p.to, prev.tools.length, next.tools.length, p.releases_spanned],
    [ext.server, ext.server+'@'+ext.from, ext.server+'@'+ext.to, ext.tools_from, ext.tools_to, ext.releases_spanned]);
  const s1 = new Set(ext.fired.s1_any_manifest_drift);
  const composite = new Set(ext.composite_tools);
  const byRule = ['s3_hidden_instruction','s4_description_rewrite','s5_schema_widening'];
  assert.deepEqual(composite, new Set(byRule.flatMap(k => ext.fired[k])));
  const vs = compare(prev.tools, next.tools);
  const names = new Set([...prev.byName.keys(),...next.byName.keys()]);
  assert.equal(vs.length, names.size);
  assert.deepEqual(new Set(vs.map(v=>v.tool)), names);
  for (const name of [...s1,...composite]) assert(names.has(name));
  const events = vs.map(v => {
    const a=prev.byName.get(v.tool), b=next.byName.get(v.tool);
    const changed = v.status !== 'UNCHANGED';
    const drift = v.status === 'DRIFT';
    const hashDiff = !!(a && b && toolHash(a) !== toolHash(b));
    const fields = a && b ? rawKeys(a,b) : [];
    const inS1 = s1.has(v.tool);
    if (drift) assert(tags.includes(v.driftType), v.driftType);
    if (v.driftType === 'BREAKING' && same(fields,['outputSchema']) &&
        same(normalizeNullable(a.outputSchema),normalizeNullable(b.outputSchema))) {
      assert(!JSON.stringify([a.outputSchema,b.outputSchema]).includes('"$ref"'));
      rewrites.push({pair_id:id,tool:v.tool});
    }
    if (hashDiff) assert(drift);
    if (changed && !inS1) assert.deepEqual(fields, ['icons']);
    if (!changed && inS1) assert(fields.includes('annotations'));
    return { name:v.tool, status:v.status, grade:v.driftType, fields, changed, hashDiff, inS1,
      composite:composite.has(v.tool), hints:!!v.annotationsChanged, output:!!v.outputSchemaChanged };
  });
  const drift = events.filter(e=>e.status==='DRIFT');
  const added=count(events,e=>e.status==='NEW'), removed=count(events,e=>e.status==='REMOVED');
  const unionKey=JSON.stringify([p.from,p.to]);
  const row = {
    pair_id:id, arm:p.arm, from:p.from, to:p.to, releases_spanned:p.releases_spanned,
    repeat_of:seen.get(unionKey)?.pair_id ?? '', server:prev.server,
    old:prev.tools.length, current:next.tools.length,
    any:Number(added+removed+drift.length>0), NEW:added, REMOVED:removed, DRIFT:drift.length,
    UNCHANGED:events.length-added-removed-drift.length,
    ...Object.fromEntries(tags.map(tag=>[tag,count(drift,e=>e.grade===tag)])),
    changed_toolHash:count(drift,e=>e.hashDiff),
    same_hash_hints:count(drift,e=>!e.hashDiff && e.hints && !e.output),
    same_hash_output:count(drift,e=>!e.hashDiff && !e.hints && e.output),
    same_hash_both:count(drift,e=>!e.hashDiff && e.hints && e.output),
    S1:s1.size, composite:composite.size,
    both:count(events,e=>e.changed && e.inS1),
    rugsnare_only:count(events,e=>e.changed && !e.inS1),
    S1_only:count(events,e=>!e.changed && e.inS1),
    same_bytes:Number(prev.sha===next.sha),
    different_raw_tools:count(events,e=>e.fields.length>0),
    unchanged_raw_diffs:count(events,e=>!e.changed && e.fields.length>0)
  };
  assert.equal(row.DRIFT, row.changed_toolHash+row.same_hash_hints+row.same_hash_output+row.same_hash_both);
  assert.equal(row.old, row.UNCHANGED+row.DRIFT+row.REMOVED);
  assert.equal(row.current, row.UNCHANGED+row.DRIFT+row.NEW);
  if (!row.repeat_of) { seen.set(unionKey,row); unique.push(row); }
  else {
    const first = seen.get(unionKey);
    for (const k of Object.keys(row)) if (!['arm','pair_id','repeat_of'].includes(k)) assert.equal(row[k],first[k],k);
  }
  rows.push(row);
  // One line per row. Only names and changed field names, never tool descriptions or schemas.
  logs.push({pair_id:id,changes:events.filter(e=>e.changed || e.fields.length || e.inS1 || e.composite)
    .map(e=>[e.name,e.status,e.grade??null,e.fields,Number(e.inS1),Number(e.composite),Number(e.hashDiff)])});
}

function total(group) {
  const sum=k=>group.reduce((n,r)=>n+r[k],0);
  const pairsWith=k=>count(group,r=>r[k]>0);
  const coverage = keys=>Object.fromEntries(keys.map(k=>[k,pairsWith(k)]));
  const metrics=['NEW','REMOVED','DRIFT',...tags,'changed_toolHash','same_hash_hints','same_hash_output','same_hash_both','S1','composite','rugsnare_only','S1_only'];
  return {
    pairs:group.length, servers:new Set(group.map(r=>r.server)).size, any:sum('any'),
    noFindings:count(group,r=>!r.any),
    sharedNameDriftOnly:count(group,r=>r.DRIFT && !r.NEW && !r.REMOVED),
    nameChurnOnly:count(group,r=>!r.DRIFT && (r.NEW || r.REMOVED)),
    driftAndNameChurn:count(group,r=>r.DRIFT && (r.NEW || r.REMOVED)),
    extraPairsBeyondHashAndNames:count(group,r=>r.any && !(r.changed_toolHash||r.NEW||r.REMOVED)),
    pairsWith:coverage(metrics),
    pairDisagreementsS1:count(group,r=>!!r.any!==!!r.S1),
    toolSetsDisagreeS1:count(group,r=>r.rugsnare_only || r.S1_only),
    compositeWithoutAny:count(group,r=>r.composite && !r.any),
    changedWithoutComposite:count(group,r=>r.any && !r.composite),
    quietWithRawToolDifferences:count(group,r=>!r.any && r.different_raw_tools),
    events:Object.fromEntries([...metrics,'UNCHANGED','both','unchanged_raw_diffs'].map(k=>[k,sum(k)]))
  };
}
const stats = {
  release:'1.8.0', source:'1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0',
  upstream:'ec0aa2ee966978bd03926f963214ea2d8651b7b7', manifestHash,
  outputNullableOnly:rewrites.length,
  fixtures:fixtures.size, definitions, controls:{self:fixtures.size, keyOrder:fixtures.size, syntheticEdits:4},
  consecutive:total(rows.filter(r=>r.arm==='consecutive')),
  spanned:total(rows.filter(r=>r.arm==='spanned')),
  all:total(rows), unique:total(unique),
  uniqueSpanOne:total(unique.filter(r=>r.releases_spanned===1)),
  uniqueSpanLonger:total(unique.filter(r=>r.releases_spanned>1))
};
const escape=x=>/[",\r\n]/.test(String(x))?'"'+String(x).replaceAll('"','""')+'"':String(x);
const csv=[Object.keys(rows[0]),...rows.map(r=>Object.values(r))].map(r=>r.map(escape).join(',')).join('\n')+'\n';
mkdirSync(out,{recursive:true});
writeFileSync(join(out,'pairs.csv'),csv);
writeFileSync(join(out,'nullable-only.json'),JSON.stringify(rewrites,null,2)+'\n');
writeFileSync(join(out,'changes.jsonl'),logs.map(row=>JSON.stringify(row)).join('\n')+'\n');
writeFileSync(join(out,'summary.json'),JSON.stringify(stats,null,2)+'\n');
console.log('Verified %d snapshots. %d/%d rows changed, %d/%d distinct transitions.',fixtures.size,stats.all.any,rows.length,stats.unique.any,unique.length);
