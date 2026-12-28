import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareAccess } from '../src/access.js';
import { createRevocationGuard } from '../src/revocations.js';
import { commitMigration } from '../src/migration.js';
import { ensureKeys, readVerifiedPins, checkPinUpdate, signPinsFile, verifyPinsFile } from '../src/receipts.js';
import { policyVersionFor } from '../src/pins.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const mcp = fileURLToPath(new URL('../src/mcp-server.js', import.meta.url));
const call = { method: 'tools/call', params: { name: 'read' } };
const settings = cwd => ({ cwd, server: 'svc', transport: 'stdio', mode: 'enforce' });

function fixture(t, signed = true) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-policy-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 5 }));
  const file = name => path.join(cwd, '.rugsnare', name);
  fs.mkdirSync(file('.'));
  const cmd = { command: process.execPath, args: [mcp] };
  const pins = { version: 1, policyVersion: policyVersionFor(), servers: {
    svc: { cmd, tools: { read: { approved: true, hash: 'b'.repeat(64) } } },
  } };
  fs.writeFileSync(file('pins.json'), '\uFEFF' + JSON.stringify(pins));
  fs.writeFileSync(path.join(cwd, 'reviewed.json'), JSON.stringify({ mcpServers: { svc: cmd } }));
  if (signed) { ensureKeys(cwd); signPinsFile(cwd); }
  const run = (args, status = 2) => {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 20000,
      env: { PATH: process.env.PATH, HOME: cwd, USERPROFILE: cwd } });
    assert.equal(r.status, status, r.error?.message ?? r.stderr);
    return r.stderr;
  };
  return { cwd, file, run };
}

test('ordinary proxy uses a single verified snapshot, including a Windows BOM', t => {
  const { cwd, file } = fixture(t);
  let reads = 0;
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (filename, ...args) => {
    const data = read(filename, ...args);
    if (filename === file('pins.json') && ++reads === 1) {
      fs.writeFileSync(filename, JSON.stringify({ version: 1, servers: {} }));
    }
    return data;
  });
  const result = prepareAccess(settings(cwd));
  assert.equal(result.signed, true);
  assert.equal(reads, 1);
  assert.equal(result.pins.servers.svc.tools.read.approved, true);
  assert.throws(() => prepareAccess(settings(cwd)), /TAMPERED/);
});

test('pin writers stop before starting a server or signing a tampered baseline', t => {
  const { file, cwd, run } = fixture(t);
  const cmd = { command: process.execPath, args: ['-e', "require('node:fs').writeFileSync('called','')"] };
  fs.writeFileSync(file('pins.json'), JSON.stringify({ version: 1, policyVersion: policyVersionFor(),
    servers: { svc: { cmd, tools: {} } } }));
  const snapshot = () => ['pins.json', 'pins.sig', 'pins.pub.pem'].map(name => fs.readFileSync(file(name)));
  const before = snapshot();
  for (const args of [['scan'], ['scan', '--config', 'reviewed.json'], ['approve', 'svc'],
    ['unpin', 'svc'], ['skills', 'scan']]) {
    assert.match(run([...args, '--allow-unsigned-pins']), /TAMPERED/);
    assert.deepEqual(snapshot(), before);
    assert.equal(fs.existsSync(path.join(cwd, 'called')), false);
  }
});

test('a leftover signature with missing pins is not a first scan', t => {
  const { file, run } = fixture(t, false);
  fs.unlinkSync(file('pins.json'));
  fs.writeFileSync(file('pins.sig'), '{"hash":"00","sig":"00"}');
  assert.match(run(['scan', '--config', 'reviewed.json']), /Missing pins.json.*Restore/);
  assert.equal(fs.existsSync(file('pins.json')), false);
});

test('dangling signature and committed key cannot fall back to a different trust mode',
  t => {
    for (const name of ['pins.sig', 'pins.pub.pem']) {
      const { cwd, file } = fixture(t);
      fs.unlinkSync(file(name));
      try {
        fs.symlinkSync(file('unavailable'), file(name), 'file');
      } catch (err) {
        if (process.platform !== 'win32' || err.code !== 'EPERM') throw err;
        // A junction is possible without Windows file symlink privileges.
        // In both cases the directory entry exists, but its target does not.
        fs.symlinkSync(file('unavailable'), file(name), 'junction');
        t.diagnostic('Windows file symlink unavailable, exercised a dangling junction.');
      }
      assert.equal(fs.lstatSync(file(name)).isSymbolicLink(),true);
      assert.equal(verifyPinsFile(cwd).status, 'tampered');
      assert.throws(() => readVerifiedPins(cwd, { allowUnsignedPins: true }), /TAMPERED/);
    }
  });

test('a fresh signing key allows a full reviewed scan, but cannot restore a deleted committed signature', t => {
  const { file, cwd, run } = fixture(t, false);
  ensureKeys(cwd);
  assert.match(run(['scan']), /Unsigned baseline/);
  run(['scan', '--config', 'reviewed.json'], 0);
  assert.equal(verifyPinsFile(cwd).status, 'ok');
  fs.unlinkSync(file('pins.sig'));
  assert.match(run(['scan', '--config', 'reviewed.json']), /unsigned.*Restore/);
  assert.equal(fs.existsSync(file('pins.sig')), false);
});

test('a signer change during discovery blocks both updates and migrations even with identical pin bytes', t => {
  const { cwd, file } = fixture(t);
  const initial = readVerifiedPins(cwd);
  fs.rmSync(file('keys'), { recursive: true });
  ensureKeys(cwd);
  assert.throws(() => checkPinUpdate(initial, cwd), /signing key does not match/);
  signPinsFile(cwd);
  const bytes = fs.readFileSync(file('pins.sig'));
  assert.equal(verifyPinsFile(cwd).status, 'ok');
  assert.throws(() => checkPinUpdate(initial, cwd), /changed during discovery/);
  assert.throws(() => commitMigration(cwd, initial.pins, initial), /changed during discovery/);
  assert.deepEqual(fs.readFileSync(file('pins.sig')), bytes);
  assert.equal(fs.existsSync(file('backups')), false);
});

test('a disappearing revocation file blocks the first call until a valid file is restored', t => {
  const { cwd, file } = fixture(t);
  const name = file('revocations.json');
  const open = fs.openSync;
  let attempts = 0;
  t.mock.method(fs, 'openSync', (f, ...args) => {
    // Older Node versions also use fs.openSync(path, 'w') for the test writes.
    if (f === name && typeof args[0] === 'number' && ++attempts === 1) fs.unlinkSync(name);
    return open(f, ...args);
  });
  const check = createRevocationGuard(cwd, 'svc');
  assert.equal(check(call), null);
  assert.equal(attempts, 0);
  fs.writeFileSync(name, JSON.stringify({ version: 1, revoked: [] }));
  assert.equal(check(call).reason, 'revocation-state-unavailable');
  assert.equal(check(call).reason, 'revocation-state-unavailable');
  fs.writeFileSync(name, JSON.stringify({ version: 1, revoked: [{ server: 'svc', tool: 'read' }] }));
  assert.equal(check(call).reason, 'tool-revoked');
});

test('oversized profiles and dangling local policy links fail closed', t => {
  const { cwd, file } = fixture(t);
  const profile = file('access-profiles.json');
  const configure = () => prepareAccess({ ...settings(cwd), accessProfile: 'reader' });
  fs.writeFileSync(profile, ' '.repeat(1024 * 1024 + 1));
  assert.throws(configure, /regular local file up to 1 MiB/);
  if (process.platform !== 'win32') {
    fs.unlinkSync(profile);
    fs.symlinkSync(file('unavailable'), file('revocations.json'));
    fs.symlinkSync(file('unavailable'), profile);
    assert.equal(createRevocationGuard(cwd, 'svc')(call).reason, 'revocation-state-unavailable');
    assert.throws(configure, /regular local file/);
  }
});
