// Read static JSON only. No package installation, network, grants or server starts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { canonicalJson, toolHash } from '../../product/src/hash.js';
import { compareToolSnapshot, pinTool } from '../../product/src/pins.js';
import { generateExamples } from '../../product/src/impact.js';
import { compareArguments } from '../../product/src/argument-review.js';

const [root, samplePath] = process.argv.slice(2);
if (!root) throw new Error('Provide the export-atr727 path and optionally a new local samples path.');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function load(path, digest) {
  const bytes = readFileSync(join(root, path));
  assert.equal(sha(bytes), digest, path);
  return JSON.parse(bytes);
}
const manifest = load('manifest.json', '59f353c5df1745f823c5b8e1b99b5bbe5fdb3fa97906064d907d827eaae13b95');
const data = new Map(), packages = new Set();
for (const capture of manifest.fixtures) {
  assert.match(capture.file, /^fixtures\/[\w.-]+\/[\w.+-]+\.json$/);
  const pkg = capture.file.split('/')[1];
  packages.add(pkg);
  const { tools, nextCursor } = load(capture.file, capture.sha256).result;
  assert.ok(nextCursor == null && tools.length === capture.labels.length);
  const index = new Map(tools.map(t => [t.name, t]));
  assert.equal(index.size, tools.length);
  assert(!data.has(capture.id));
  data.set(capture.id, { pkg, tools, index });
}
const order = [...packages].sort((a, b) => sha('rs19-field-v1/' + a) < sha('rs19-field-v1/' + b) ? -1 : 1);
const rows = new Map(order.map((pkg, i) => [pkg, {
  split: i % 3 ? 'reference' : 'evaluation', package: pkg, pairs: 0, duplicates: 0,
  changedPairs: 0, drift: 0, added: 0, removed: 0, unchanged: 0,
  inputChanges: 0, inputOnly: 0, noProbes: 0, noKnownDecision: 0,
  shared: 0, 'old-only': 0, 'new-only': 0, neither: 0, unknown: 0,
}]));
const samples = samplePath ? openSync(samplePath, 'wx', 0o600) : null;
const seen = new Set();
for (const pair of manifest.pairs) {
  const before = data.get(pair.from), after = data.get(pair.to);
  assert.equal(before.pkg, after.pkg);
  const row = rows.get(before.pkg);
  const key = canonicalJson([pair.from, pair.to]);
  if (seen.has(key)) { row.duplicates++; continue; }
  seen.add(key);
  row.pairs++;
  const baseline = { tools: Object.create(null) };
  for (const t of before.tools) pinTool(baseline, t, toolHash(t));
  const results = compareToolSnapshot(baseline, after.tools, toolHash);
  if (results.some(r => r.status !== 'UNCHANGED')) row.changedPairs++;
  for (const result of results) {
    row[({ DRIFT:'drift', NEW:'added', REMOVED:'removed', UNCHANGED:'unchanged' })[result.status]]++;
    const a = before.index.get(result.tool), b = after.index.get(result.tool);
    if (!a || !b || same(a.inputSchema, b.inputSchema)) continue;
    row.inputChanges++;
    if (same({ ...a, inputSchema:b.inputSchema }, b)) row.inputOnly++;
    const probes = new Map();
    for (const tool of [a, b]) {
      for (const e of generateExamples({ tools: [tool] }).examples) {
        probes.set(canonicalJson(e.arguments), e.arguments);
      }
    }
    if (!probes.size) row.noProbes++;
    let known = false;
    const checks = [];
    for (const args of probes.values()) {
      const { decision, previous, current } = compareArguments(a, b, args);
      assert(['shared', 'old-only', 'new-only', 'neither', 'unknown'].includes(decision));
      row[decision]++;
      if (decision !== 'unknown') known = true;
      if (samples !== null) checks.push([args, previous, current]);
    }
    if (!known) row.noKnownDecision++;
    if (samples !== null && checks.length) {
      writeSync(samples, JSON.stringify([row.split, a.inputSchema, b.inputSchema, checks]) + '\n');
    }
  }
}
if (samples !== null) closeSync(samples);
assert.deepEqual([data.size, packages.size, manifest.pairs.length, seen.size], [270, 33, 260, 251]);
console.log(Object.keys(rows.values().next().value).join(','));
for (const row of rows.values()) console.log(Object.values(row).join(','));
