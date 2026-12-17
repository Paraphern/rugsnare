import assert from 'node:assert/strict';
import {canonicalJson, toolHash} from '../../product/src/hash.js';

// Seed printed on failure for deterministic replay.
let state = Number(process.env.FUZZ_SEED || process.env.GITHUB_RUN_ID || 172) >>> 0;
console.log('FUZZ_SEED=' + state);
function next(n) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return Math.floor(state / 4294967296 * n);
}
const keys = ['10', '2', '__proto__', 'constructor', 'ä', 'a', '😀', '\n', '"', ''];
function value(depth) {
  const count = next(5);
  if (!depth || count < 2) return [null, true, false, state, keys[next(keys.length)]][next(5)];
  if (count === 2) return [value(depth-1), value(depth-1)];
  return Object.fromEntries(Array.from({length: count}, () => [keys[next(keys.length)], value(depth-1)]));
}
for (let i=0; i<2000; i++) {
  const schema = {type:'object', properties:value(4)};
  const tool = {name:'probe', description:keys[next(keys.length)], inputSchema:schema};
  const encoded = canonicalJson(schema);
  assert.deepEqual(JSON.parse(encoded), schema);
  assert.equal(canonicalJson(JSON.parse(encoded)), encoded);
  assert.equal(toolHash(tool), toolHash({...tool, inputSchema:Object.fromEntries(Object.entries(schema).reverse())}));
  assert.notEqual(toolHash(tool), toolHash({...tool, description:tool.description+'!'}));
}
