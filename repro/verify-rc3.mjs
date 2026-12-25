// Run from the review checkout. Arguments are absolute or relative paths to
// the installed candidate CLI and the separately reviewed 1.8.0 CLI.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const [cli, old] = process.argv.slice(2).map(p => resolve(p));
assert.ok(cli && old, 'Supply the installed candidate and 1.8.0 src/cli.js paths.');
const dir = resolve(dirname(cli), '..');
const read = p => readFileSync(join(root, p), 'utf8');
const candidate = '1.9.0-rc.3';
const manifest = new Map();
for (const line of read('repro/rc3-sources.sha256').trim().split(/\r?\n/)) {
  const match = /^([0-9a-f]{64})  product\/(package\.json|src\/[A-Za-z0-9._-]+\.m?js)$/.exec(line);
  assert.ok(match, 'Invalid source manifest line');
  const [, digest, file] = match;
  assert.ok(!manifest.has(file));
  manifest.set(file, digest);
}
for (const base of [dir, join(root, 'product')]) {
  const names = ['package.json', ...readdirSync(join(base, 'src')).map(x => 'src/' + x)];
  assert.deepEqual(names.sort(), [...manifest.keys()].sort(), 'Unexpected runtime file list');
  for (const name of names) {
    const bytes = readFileSync(join(base, name));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.get(name), name);
  }
}
function run(binary, ...args) {
  const result = spawnSync(binary, args, { cwd: root, encoding: 'utf8', timeout: 600000, maxBuffer: 16 << 20 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, [args[0], result.stderr.slice(-1400), result.stdout.slice(-600)].join('\n'));
  return result.stdout.trim();
}
const execute = (...args) => run(process.execPath, ...args);
assert.equal(execute(cli, 'version'), 'rugsnare ' + candidate);
assert.equal(execute(old, 'version'), 'rugsnare 1.8.0');
console.log(manifest.size, 'installed and checkout runtime files agree with the candidate manifest.');
console.log(execute('repro/installed-review.mjs', cli));
console.log(execute('repro/installed-review.mjs', cli, old));
execute('--test', 'repro/approval/shared-cases/cases.test.mjs', 'experiments/returning-tools/pending.test.mjs',
  'tools/return-review.test.mjs', 'product/test/low-impact-controls.test.js');
console.log(run(process.env.PYTHON || 'python3', 'repro/approval-binding/check.py'));
const groups = JSON.parse(read('product/test/fixtures/histor-returns.json')).events;
assert.equal(createHash('sha256').update(JSON.stringify(groups)).digest('hex'),
  '49f44e88cf26f889c1faf8354cc1386e4547548913deca8427bed3652e4f3e6d');
execute('--test', '--test-name-pattern=HISTOR', 'product/test/tool-return.test.js');
console.log('Frozen shared inputs, paired receiver checks, pending approvals and HISTOR passed.');
const rows = text => text.trim().split(/\r?\n/).map(line => JSON.parse(line));
function baseline(record) {
  assert.equal(record.version, candidate);
  return { ...record, version: '1.8.0' };
}
assert.deepEqual(baseline(JSON.parse(execute('repro/approval-scope/run.mjs', '.'))),
  JSON.parse(read('repro/approval-scope/expected.json')));
assert.deepEqual(JSON.parse(execute('repro/argument-review/run.mjs')),
  JSON.parse(read('repro/argument-review/expected.json')));
console.log('Approval scope and argument review agree with frozen expectations.');
for (const key of ['candidate', 'restart']) {
  const records = rows(execute('experiments/returning-tools/probe.mjs', '--' + key, '.'));
  assert.deepEqual(records.map(baseline), rows(read('experiments/returning-tools/' + key + '.jsonl')));
  console.log(key, records.length, 'outcomes match apart from the checked release label.');
}
console.log('Local checks complete. No new AI client, field corpus or independent operator run.');
