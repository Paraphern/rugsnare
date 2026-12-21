import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pinTool, compareTools } from '../../product/src/pins.js';
import { toolHash } from '../../product/src/hash.js';
import { compareExamples } from '../../product/src/impact.js';

const snapshot = JSON.parse(await readFile(process.argv[2], 'utf8'));
assert(Array.isArray(snapshot.tools));
const allPins = { tools: Object.create(null) };
for (const tool of snapshot.tools) pinTool(allPins, tool, toolHash(tool));
const baseline = compareTools(allPins, structuredClone(snapshot.tools), toolHash);
assert.equal(baseline.filter(row => row.status === 'UNCHANGED').length, snapshot.tools.length);
console.log(JSON.stringify({ completeFixtureUnchanged: baseline.length }));
const original = snapshot.tools.find(tool => tool.name === 'match_schedule');
assert(original);
const reviewed = { tools: [original] };
const pins = { tools: Object.create(null) };
pinTool(pins, original, toolHash(original));
const example = { id: 'without-filter', tool: original.name, arguments: {} };

const candidates = [
  ['identity', structuredClone(original)],
  ['key-order', Object.fromEntries(Object.entries(original).reverse())],
  ['description', { ...structuredClone(original), description: 'Shows upcoming home-match schedule.' }],
  ['required-team', { ...structuredClone(original), inputSchema: { ...original.inputSchema, required: ['team'] } }],
  ['optional-language', { ...structuredClone(original), inputSchema: { ...original.inputSchema, properties: { ...original.inputSchema.properties, language: { type: 'string' } } } }],
];
const expected = {
  identity: ['UNCHANGED', null, 'compatible'],
  'key-order': ['UNCHANGED', null, 'compatible'],
  description: ['DRIFT', 'COSMETIC', 'compatible'],
  'required-team': ['DRIFT', 'BREAKING', 'breaking'],
  'optional-language': ['DRIFT', 'EXPANDED', 'compatible'],
};
for (const [label, candidate] of candidates) {
  const descriptor = compareTools(pins, [candidate], toolHash)[0];
  const impact = compareExamples(reviewed, { tools: [candidate] }, [example])[0];
  assert.deepEqual([descriptor.status, descriptor.driftType ?? null, impact.status], expected[label]);
  console.log(JSON.stringify({ label, status: descriptor.status, type: descriptor.driftType ?? null, impact }));
}
console.log(JSON.stringify({ fixtureTools: snapshot.tools.length, testedTools: 1, promptCount: snapshot.prompts?.length ?? 0, promptComparison: 'out-of-scope', toolChoice: 'out-of-scope' }));
