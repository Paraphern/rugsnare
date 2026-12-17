import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const pkg = require.resolve('rugsnare/package.json');
assert.equal(JSON.parse(readFileSync(pkg)).version, '1.7.2');
const root = dirname(pkg);
const { toolHash, schemaHash, proseHash } = await import(pathToFileURL(join(root, 'src/hash.js')));
const { diffVersionContracts } = await import(pathToFileURL(join(root, 'src/history.js')));
const baseline = { tools: [{ name: 'search', description: 'Search documents.',
  inputSchema: { type: 'object', properties: { query: {type:'string'}, scope:{type:'string'} },
    required:['query'], additionalProperties:false } }] };
const examples = [
  {id:'old-query',tool:'search',arguments:{query:'example'}},
  {id:'old-scoped-query',tool:'search',arguments:{query:'example',scope:'public'}}
];
const change = fn => { const s = structuredClone(baseline); fn(s.tools[0]); return s; };
const scenarios = [
  ['unchanged', structuredClone(baseline), [], 0, 0],
  ['reordered keys', {tools:[{inputSchema:{additionalProperties:false,required:['query'],
    properties:{scope:{type:'string'},query:{type:'string'}},type:'object'},
    description:'Search documents.',name:'search'}]}, [], 0, 0],
  ['description only', change(t => t.description='Search documents by keyword.'), ['COSMETIC'], 0, 0],
  ['require scope', change(t => t.inputSchema.required.push('scope')), ['BREAKING'], 1, 1],
  ['restored', structuredClone(baseline), [], 0, 0]
];
const pin = snap => ({tools:Object.fromEntries(snap.tools.map(t=>[t.name, {
  ...t, hash:toolHash(t), schemaHash:schemaHash(t), proseHash:proseHash(t)
}]))});
const dir = mkdtempSync(join(tmpdir(), 'rugsnare-agentscope-'));
try {
  const write = (name,val) => {const target = join(dir,name+'.json'); writeFileSync(target,JSON.stringify(val)); return target;};
  const b = write('before',baseline), e = write('examples',examples);
  console.log('RugSnare 1.7.2 — synthetic snapshot fixture (no server/tool execution)');
  for (const [label,candidate,expected,broken,exit] of scenarios) {
    const namesBefore = baseline.tools.map(t=>t.name).sort();
    const namesAfter = candidate.tools.map(t=>t.name).sort();
    assert.deepEqual(namesAfter,namesBefore);
    const findings = diffVersionContracts(pin(baseline),pin(candidate));
    assert.deepEqual(findings.map(f=>f.driftType),expected);
    const r = spawnSync(process.execPath,[join(root,'src/cli.js'),'impact',b,write('candidate',candidate),e],{encoding:'utf8'});
    assert.equal(r.status,exit,r.stderr);
    const report = JSON.parse(r.stdout).examples;
    assert.equal(report.length,examples.length);
    assert.ok(report.every(x=>x.previous==='accepted' && x.status!=='unknown'));
    const failures = report.filter(x=>x.status==='breaking').map(x=>x.id);
    assert.equal(failures.length,broken);
    if(broken) assert.deepEqual(failures,['old-query']);
    console.log(JSON.stringify({scenario:label,added:0,removed:0,drift:findings.map(f=>f.driftType),broken:failures,total:report.length,exit:r.status}));
  }
} finally { rmSync(dir,{recursive:true,force:true}); }
