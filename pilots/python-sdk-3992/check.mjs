import {schemaHash} from '../../product/src/hash.js';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const hashes = {};
for (const [label,inputSchema] of Object.entries(JSON.parse(readFileSync(0,'utf8')))) {
  hashes[label] = schemaHash({name:'greet',inputSchema});
  console.log(label, hashes[label].slice(0,16));
}
assert.ok(hashes.flat);
assert.equal(hashes.flat, hashes.override);
assert.notEqual(hashes.flat, hashes.nested);
