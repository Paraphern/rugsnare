// Run from any working directory with Node 24 and Python 3, with no external service.
// node repro/verify-rc.mjs [installed-cli [stable-1.8.0-cli [historical-1.6.0-repo]]]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const [cli = join(root, 'product/src/cli.js'), old, historical] = process.argv.slice(2).map(p => resolve(p));
const read = p => readFileSync(join(root, p), 'utf8');
const candidate = '1.9.0-rc.1';
const node = process.execPath;
const run = (binary, ...args) => {
  const result = spawnSync(binary, args, { cwd: root, encoding: 'utf8', timeout: 180000, maxBuffer: 16 << 20 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, [args[0], result.stderr.slice(-1800), result.stdout.slice(-600)].join('\n'));
  return result.stdout.trim();
};
const execute = (...args) => run(node, ...args);
const python = script => run(process.env.PYTHON || 'python3', script);
assert.equal(execute(cli, 'version'), 'rugsnare ' + candidate);
for (const line of read('repro/validation-19/sources.sha256').trim().split('\n')) {
  const [hex, file] = line.trimEnd().split('  ');
  assert.match(file, /^product\/(?:package\.json|src\/[A-Za-z0-9._-]+)$/);
  const bytes = readFileSync(resolve(dirname(cli), '..', file.slice('product/'.length)));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hex, file);
}
console.log('Installed runtime matches the client study manifest.');
console.log(python('repro/approval-binding/check.py'));
console.log(python('repro/validation-19/check.py').split('\n').filter(l => l.includes('.csv')).join('\n'));
execute('--test', 'experiments/returning-tools/pending.test.mjs');
execute('--test', 'tools/return-review.test.mjs');
// Protect the exact grouping as well as the per-category counts, including on CRLF checkouts.
const groups = JSON.parse(read('product/test/fixtures/histor-returns.json')).events;
assert.equal(createHash('sha256').update(JSON.stringify(groups)).digest('hex'),
  '49f44e88cf26f889c1faf8354cc1386e4547548913deca8427bed3652e4f3e6d', 'Check the HISTOR return groups against the frozen snapshot.');
execute('--test', '--test-name-pattern=HISTOR', 'product/test/tool-return.test.js');
console.log('Return review summary and HISTOR return groups passed on stdio and HTTP.');
const baseline = record => {
  assert.equal(record.version, candidate);
  return { ...record, version: '1.8.0' };
};
const rows = text => text.trim().split(/\r?\n/).map(line => JSON.parse(line));
const probe = 'experiments/returning-tools/probe.mjs';
for (const key of ['candidate', 'restart']) {
  const records = rows(execute(probe, '--' + key, '.'));
  assert.deepEqual(records.map(baseline), rows(read('experiments/returning-tools/' + key + '.jsonl')));
  console.log(key, records.length, 'outcomes match apart from the checked release label.');
}
assert.deepEqual(baseline(JSON.parse(execute('repro/approval-scope/run.mjs', '.'))),
  JSON.parse(read('repro/approval-scope/expected.json')));
assert.deepEqual(JSON.parse(execute('repro/argument-review/run.mjs')),
  JSON.parse(read('repro/argument-review/expected.json')));
console.log('Pending approvals, frozen comparisons and signed read-only exception passed.');
console.log(execute('repro/installed-review.mjs', cli));
if (old) console.log(execute('repro/installed-review.mjs', cli, old));
else console.log('Skipped stable upgrade and rollback. Supply the 1.8.0 CLI for this test.');
if (historical) {
  const original = rows(execute(probe, historical, resolve(dirname(old), '../..')));
  assert.deepEqual(original, rows(read('experiments/returning-tools/results.jsonl')));
  console.log(original.length, 'historical outcomes match including versions.');
} else console.log('Skipped historical comparison. Supply both older checkouts for this test.');
