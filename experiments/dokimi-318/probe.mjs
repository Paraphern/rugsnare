import assert from 'node:assert/strict';
import fs from 'node:fs';
import { proseHash, toolHash, canonicalJson } from './node_modules/rugsnare/src/hash.js';
import pkg from './node_modules/rugsnare/package.json' with {type:'json'};
const {version} = pkg;
const [before, after] = JSON.parse(fs.readFileSync(new URL('./observations.json', import.meta.url), 'utf8'));
const digest = /^[a-f0-9]{64}$/;
function scopeOf(server) {
  return server?.url ? {transport:'http', locator:server.url}
    : server?.package ? {transport:'stdio', locator:server.package} : null;
}
function lookup(obs, cell) {
  const s = obs.servers[cell.server];
  if (!s || canonicalJson(scopeOf(s)) !== canonicalJson(cell.scope) ||
      s.version !== cell.version || !Array.isArray(s.tools)) return null;
  const found = s.tools.filter(t => t.name === cell.tool);
  if (found.length !== 1 || !digest.test(found[0].hash) || typeof found[0].description !== 'string') return null;
  return found[0];
}
function inspect(b, a, cell) {
  const old = lookup(b,cell), now = lookup(a,cell);
  if (!old || !now) return {state:'unknown', reason:'missing-or-mismatched-observation'};
  const descriptionChanged = proseHash(old) !== proseHash(now);
  return {state:old.hash !== now.hash || descriptionChanged ? 'recheck' : 'same-observed-digest',
    descriptionChanged, oldHash:old.hash, newHash:now.hash};
}
const cell = (server,tool) => ({server,tool,scope:scopeOf(before.servers[server]),version:before.servers[server].version});
const cells = [
  cell('context7-hosted','resolve-library-id'),
  cell('context7-hosted','query-docs'),
  cell('server-memory','create_relations')
];
const real = cells.map(c => ({...c,...inspect(before,after,c)}));
assert.deepEqual(real.map(c=>[c.state,c.descriptionChanged]),
  [['recheck',true],['recheck',true],['same-observed-digest',false]]);
const absent=structuredClone(after); delete absent.servers['context7-hosted'];
const duplicate=structuredClone(after); duplicate.servers['context7-hosted'].tools.push(duplicate.servers['context7-hosted'].tools[0]);
const reconfigured=structuredClone(after); reconfigured.servers['context7-hosted'].url='https://example.invalid/mcp';
const differentVersion=structuredClone(after); differentVersion.servers['server-memory'].version='999.0.0';
const reordered=structuredClone(before); reordered.servers['context7-hosted'].tools.reverse();
const controls = [
  ['unchanged',inspect(before,before,cells[0]),'same-observed-digest'],
  ['list order',inspect(before,reordered,cells[0]),'same-observed-digest'],
  ['missing server',inspect(before,absent,cells[0]),'unknown'],
  ['duplicate tool',inspect(before,duplicate,cells[0]),'unknown'],
  ['other endpoint',inspect(before,reconfigured,cells[0]),'unknown'],
  ['other package version',inspect(before,differentVersion,cells[2]),'unknown'],
];
for (const [label,result,want] of controls) assert.equal(result.state,want,label);
const t = {name:'synthetic',description:'Original',inputSchema:{type:'object',properties:{x:{type:'string'},y:{type:'number'}}}};
assert.equal(toolHash(t),toolHash({...t,inputSchema:{properties:{y:{type:'number'},x:{type:'string'}},type:'object'}}));
assert.notEqual(toolHash(t),toolHash({...t,description:'Changed'}));
console.log(JSON.stringify({version,from:before.commit,to:after.commit,observed:real,
  controls:controls.map(([label,r])=>({label,state:r.state})),
  syntheticHashControls:'2 passed'},null,2));
