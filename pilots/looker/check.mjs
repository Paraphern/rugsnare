import assert from 'node:assert/strict';
import { compareExamples } from '../../product/src/impact.js';
import { readJsonFile } from '../../product/src/jsonfile.js';
import { getVersion } from '../../product/src/version.js';

// Input schema transcribed from the test in googleapis/mcp-toolbox PR 4858.
// Compare schema acceptance, never the workspace selected by Looker.
const tool = 'dev_mode';
const snapshot = inputSchema => ({ tools: [{ name: tool, inputSchema }] });
const property = { type: 'boolean', description: 'Whether to set Dev Mode.' };
const shape = { type: 'object', properties: { devMode: { ...property, default: true } }, required: [] };
const required = { type: 'object', properties: { devMode: property }, required: ['devMode'] };
const closed = { additionalProperties: false };
const variants = {
  baseline: snapshot(shape),
  closedOnly: snapshot({ ...shape, ...closed }),
  requiredOnly: snapshot(required),
  both: snapshot({ ...required, ...closed }),
};

const cases = [
  ['off', { devMode: false }, 'AAAA'],
  ['on', { devMode: true }, 'AAAA'],
  ['empty', {}, 'AARR'],
  ['docKey', { enable: false }, 'ARRR'],
  ['conflict', { devMode: true, enable: false }, 'ARAR'],
  ['null', { devMode: null }, 'RRRR'],
  ['string', { devMode: 'false' }, 'RRRR'],
];
const examples = cases.map(([id, args]) => ({ id, tool, arguments: args }));
const evaluate = candidate => compareExamples(variants.baseline, candidate, examples).map(row => row.current);
const states = { A: 'accepted', R: 'rejected' };
const results = {};
for (const [i, [name, candidate]] of Object.entries(variants).entries()) {
  results[name] = evaluate(candidate);
  assert.deepEqual(results[name], cases.map(row => states[row[2][i]]), name);
}

if (process.argv[2]) {
  const capture = readJsonFile(process.argv[2]);
  const tools = (capture.result ?? capture).tools;
  assert.ok(Array.isArray(tools), 'Expected tools/list result or JSON-RPC response');
  const matches = tools.filter(t => t.name === tool);
  assert.ok(matches.length === 1 && matches[0].inputSchema, 'Expected exactly one dev_mode schema');
  results.capture = evaluate(snapshot(matches[0].inputSchema));
}

console.log('RugSnare', getVersion(), 'offline inputSchema checks');
console.log(['case', ...Object.keys(results)].join('\t'));
for (const [i, example] of examples.entries()) {
  console.log([example.id, ...Object.values(results).map(column => column[i])].join('\t'));
}
// An explicit strict policy for the optional local capture, not a claim about Toolbox policy.
if (results.capture && results.capture.some((value, i) => value !== results.both[i])) {
  console.error('Capture differs from the strict candidate or has unsupported constraints.');
  process.exitCode = 1;
}
