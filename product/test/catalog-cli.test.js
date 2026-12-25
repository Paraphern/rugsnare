import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { ensureServer, savePins, pinTool } from '../src/pins.js';
import { ensureKeys, signPinsFile } from '../src/receipts.js';
import { toolHash } from '../src/hash.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const tool = { name: 'lookup', description: 'Read an item', inputSchema: { type: 'object' } };
function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'catalog-review-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  const file = (name, value) => writeFileSync(join(cwd, name), JSON.stringify(value));
  function run(args, expected = 0) {
    const proc = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 30000,
      env: { HOME: cwd, USERPROFILE: cwd, PATH: process.env.PATH } });
    assert.equal(proc.status, expected, proc.error?.message ?? proc.stdout + proc.stderr);
    assert.doesNotMatch(proc.stderr, /PRIVATE_VALUE/);
    return proc.stdout;
  }
  return { cwd, file, run };
}

test('offline digests separate profiles and never install tool pins', t => {
  const { cwd, file, run } = setup(t);
  file('tools', { tools: [tool] });
  const read = (...args) => JSON.parse(run(['review', 'digest', 'tools', ...args]));
  const first = read();
  assert.equal(first.extras, null);
  const aegis = read('aegis');
  assert.equal(first.contract, aegis.contract);
  assert.notEqual(first.extras, aegis.extras);
  file('tools', [{ ...tool, annotations: { readOnlyHint: true } }]);
  const annotated = read('mtl1');
  assert.equal(first.contract, annotated.contract);
  assert.notEqual(first.extras, annotated.extras);
  assert.equal(read('components').extras.digest, annotated.extras);
  file('tools', { tools: [tool], nextCursor: 'PRIVATE_VALUE' });
  assert.equal(JSON.parse(run(['review', 'digest', 'tools', 'components'], 1)).contract.error, 'TSD-PAGE');
  run(['review', 'digest', 'tools'], 2);
  run(['review', 'digest', 'tools', 'other'], 2);
  assert.equal(existsSync(join(cwd, '.rugsnare')), false);
});

test('export and verify one section of a local summary with a separate root', t => {
  const { file, run } = setup(t);
  file('events', { kind: 'policy-block' });
  const summary = JSON.parse(run(['review', 'summary', 'events']));
  file('report', { ...summary, internal: 'PRIVATE_VALUE' });
  const seal = JSON.parse(run(['review', 'seal', 'report']));
  file('sealed', seal);
  const encoded = run(['review', 'section', 'sealed', 'events']);
  assert.doesNotMatch(encoded, /PRIVATE_VALUE|internal|root/);
  const proof = JSON.parse(encoded);
  assert.equal(proof.value.denials, 1);
  file('proof', proof);
  const verify = (section, root, status) =>
    JSON.parse(run(['review', 'verify-section', 'proof', section, root], status)).valid;
  assert.equal(verify('events', seal.root, 0), true);
  assert.equal(verify('holds', seal.root, 1), false);
  assert.equal(verify('events', '0'.repeat(96), 1), false);
  proof.value.denials = 0;
  file('proof', proof);
  assert.equal(verify('events', seal.root, 1), false);
});

test('catalog scope must be explicit, signed and enforced before launch', t => {
  const { cwd, run } = setup(t);
  const args = ['--name', 'lab', '--quarantine-scope', 'catalog'];
  const upstream = ['--', process.execPath, '-e', "require('fs').writeFileSync('spawned','')"];
  const enforce = ['--mode', 'enforce'];
  run(['run', ...args, ...enforce, ...upstream], 2);
  const pins = { version: 1, servers: {} };
  pinTool(ensureServer(pins, 'lab', null), tool, toolHash(tool));
  savePins(pins, cwd);
  ensureKeys(cwd);
  signPinsFile(cwd);
  run(['run', ...args, '--mode', 'observe', ...upstream], 2);
  run(['run', ...args, ...enforce, '--allow-unsigned-pins', ...upstream], 2);
  run(['run', ...args, ...enforce, '--quarantine-scope', 'tool', ...upstream], 2);
  run(['run', '--name', 'lab', ...enforce, ...upstream, '--quarantine-scope', 'catalog'], 2);
  run(['run', '--name', 'lab', ...enforce, '--quarantine-scope', 'all', ...upstream], 2);
  assert.match(run(['doctor', '--runtime', ...args, ...enforce, ...upstream]), /catalog quarantine enabled/);
  assert.equal(existsSync(join(cwd, 'spawned')), false);
});
