import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { backupBaseline, cmdMigrate, commitMigration } from '../src/migration.js';
import { loadPins, policyVersionFor } from '../src/pins.js';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../src/receipts.js';

function setup(t, signed = true) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-migration-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  const dir = path.join(cwd, '.rugsnare');
  const file = name => path.join(dir, name);
  const bytes = name => fs.readFileSync(file(name));
  const backup = id => file('backups/' + id + '.json');
  const run = (...args) => {
    let output;
    cmdMigrate(args, text => { output = text; }, cwd);
    return output;
  };
  const doc = { version: 1, policyVersion: 'rugsnare-1.6.1', servers: {
    secret_service_name: { tools: { mark: { hash: 'a'.repeat(64), approved: true } } }
  } };
  fs.mkdirSync(dir);
  fs.writeFileSync(file('pins.json'), '\uFEFF' + JSON.stringify(doc) + '\r\n');
  if (signed) { ensureKeys(cwd); signPinsFile(cwd); }
  return { cwd, dir, file, bytes, backup, run };
}

test('migration preflight is offline and read-only, with explicit policy and trust guidance', t => {
  for (const signed of [true, false]) {
    const { run, dir, bytes } = setup(t, signed);
    const before = fs.readdirSync(dir);
    const raw = bytes('pins.json');
    const report = run('check');
    assert.match(report, signed ? /Signature verified/ : /Unsigned baseline/);
    assert.ok(report.includes(policyVersionFor()));
    assert.match(report, /Policy review required.*previous CLI/);
    assert.doesNotMatch(report, /secret_service_name/);
    assert.deepEqual(fs.readdirSync(dir), before);
    assert.deepEqual(bytes('pins.json'), raw);
    assert.match(run('--help'), /rollback SHA256 --confirm/);
  }
});

test('migration and confirmed rollback preserve exact pin bytes and existing restrictions', t => {
  for (const signed of [true, false]) {
    const { cwd, run, bytes, backup, file } = setup(t, signed);
    const unchanged = ['revocations.json', 'targets.json', 'target-uses/consumed', 'events.jsonl', 'receipts.jsonl'];
    fs.mkdirSync(file('target-uses'));
    for (const name of unchanged) fs.writeFileSync(file(name), 'private-state');
    const raw = bytes('pins.json');
    const proof = signed && bytes('pins.sig');
    const id = run('backup').split('\n').at(-1);
    assert.match(id, /^[a-f0-9]{64}$/);
    assert.equal(backupBaseline(cwd), id);
    const saved = JSON.parse(fs.readFileSync(backup(id)));
    assert.deepEqual(Object.keys(saved), ['version', 'pins', 'signature']);
    assert.deepEqual(Buffer.from(saved.pins, 'base64'), raw);
    assert.equal(saved.signature, signed ? proof.toString('base64') : null);
    if (process.platform !== 'win32') assert.equal(fs.statSync(backup(id)).mode & 0o077, 0);
    const result = commitMigration(cwd, loadPins(cwd));
    assert.deepEqual(result, { backup: id, rewritten: true, signed });
    assert.equal(verifyPinsFile(cwd).status, signed ? 'ok' : 'nokey');
    assert.match(run('check'), /Policies match/);
    const migrated = bytes('pins.json');
    for (const args of [[id], [id, '--yes'], ['../pins', '--confirm'], [id, '--confirm', '--force']]) {
      assert.throws(() => run('rollback', ...args));
      assert.deepEqual(bytes('pins.json'), migrated);
    }
    const beforeRollback = run('rollback', id, '--confirm').split('\n').at(-1);
    assert.notEqual(beforeRollback, id);
    assert.deepEqual(Buffer.from(JSON.parse(fs.readFileSync(backup(beforeRollback))).pins, 'base64'), migrated);
    assert.deepEqual(bytes('pins.json'), raw);
    if (signed) assert.deepEqual(bytes('pins.sig'), proof);
    assert.equal(verifyPinsFile(cwd).status, signed ? 'ok' : 'nokey');
    for (const name of unchanged) assert.equal(bytes(name).toString(), 'private-state');
  }
});

test('foreign signatures, tampered backups and unsigned replacements cannot change the active baseline', t => {
  const f = setup(t);
  const raw = f.bytes('pins.json');
  const own = backupBaseline(f.cwd);
  const altered = Buffer.from('broken');
  fs.writeFileSync(f.backup(own), altered);
  assert.throws(() => f.run('rollback', own, '--confirm'), /digest mismatch/);
  assert.throws(() => f.run('backup'), /integrity/);
  assert.deepEqual(fs.readFileSync(f.backup(own)), altered);
  for (const signed of [true, false]) {
    const alien = setup(t, signed);
    const id = backupBaseline(alien.cwd);
    fs.copyFileSync(alien.backup(id), f.backup(id));
    assert.throws(() => f.run('rollback', id, '--confirm'), /integrity|Signature requirements/);
    assert.deepEqual(f.bytes('pins.json'), raw);
    assert.equal(verifyPinsFile(f.cwd).status, 'ok');
  }
});

test('migration never silently replaces the signer, accepts damaged live pins or stores unsigned pins under a key', t => {
  const f = setup(t);
  const changed = setup(t);
  const raw = f.bytes('pins.json');
  const sig = f.bytes('pins.sig');
  for (const name of ['keys/ed25519.pem', 'keys/ed25519.pub.pem']) fs.copyFileSync(changed.file(name), f.file(name));
  assert.throws(() => commitMigration(f.cwd, loadPins(f.cwd)), /integrity/);
  fs.unlinkSync(f.file('keys/ed25519.pem'));
  assert.throws(() => commitMigration(f.cwd, loadPins(f.cwd)), /signing key/);
  assert.deepEqual(f.bytes('pins.json'), raw);
  assert.deepEqual(f.bytes('pins.sig'), sig);
  fs.appendFileSync(f.file('pins.json'), ' ');
  assert.throws(() => f.run('check'), /integrity/);
  assert.throws(() => f.run('backup'), /integrity/);
  fs.unlinkSync(f.file('pins.sig'));
  assert.throws(() => f.run('backup'), /Unsigned pins.*previous CLI/);
});

test('rollback refuses to restore removed or explicitly unapproved tools', t => {
  const f = setup(t);
  const id = backupBaseline(f.cwd);
  const pins = loadPins(f.cwd);
  pins.servers.secret_service_name.tools.mark.approved = false;
  commitMigration(f.cwd, pins);
  assert.throws(() => f.run('rollback', id, '--confirm'), /unapproved tool/);
  delete pins.servers.secret_service_name;
  commitMigration(f.cwd, pins);
  assert.throws(() => f.run('rollback', id, '--confirm'), /removed/);
});

test('interrupted second rename restores the old pair and frees the migration lock', t => {
  const f = setup(t);
  const bytes = f.bytes('pins.json');
  const sig = f.bytes('pins.sig');
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === f.file('pins.sig')) throw new Error('test write error');
    return rename(from, to);
  });
  assert.throws(() => commitMigration(f.cwd, loadPins(f.cwd)), /Previous baseline restored/);
  assert.deepEqual(f.bytes('pins.json'), bytes);
  assert.deepEqual(f.bytes('pins.sig'), sig);
  assert.equal(verifyPinsFile(f.cwd).status, 'ok');
  assert.equal(fs.existsSync(f.file('migration.lock')), false);
});

test('a concurrent migration, malformed baseline and linked backup directory fail closed', t => {
  const f = setup(t);
  fs.writeFileSync(f.file('migration.lock'), 'busy');
  assert.throws(() => commitMigration(f.cwd, loadPins(f.cwd)), /lock/);
  assert.equal(f.bytes('migration.lock').toString(), 'busy');
  const legacy = setup(t, false);
  fs.writeFileSync(legacy.file('pins.json'), '{ "private_value":');
  assert.throws(() => legacy.run('backup'), e => /Invalid pin baseline/.test(e.message) && !e.message.includes('private_value'));
  if (process.platform !== 'win32') {
    fs.symlinkSync(legacy.dir, f.file('backups'));
    assert.throws(() => f.run('backup'), /missing paths or links/);
  }
});
