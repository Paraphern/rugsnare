import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pinsPath, policyVersionFor, rugsnareDir, savePins } from './pins.js';
import { pinsPubPath, pinsSigPath, verifyPinsFile, signPinsFile } from './receipts.js';

// Fixed paths under the operator's project. The backup ID is the digest of
// the complete envelope, including the original signature when present.
// Never source verification keys, revocations or usage state from a backup.
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const backups = cwd => path.join(rugsnareDir(cwd), 'backups');
const help = `Local baseline migration
  rugsnare migrate check
  rugsnare migrate backup
  rugsnare migrate rollback SHA256 --confirm

Stop proxies and other writers. Check the original server definitions with
the old CLI and review changes before scanning with the new CLI.
Check inspects the local baseline only. Backup saves pins.json and any
pins.sig under .rugsnare/backups. Save the printed digest separately.
Rollback requires that exact digest, a valid current baseline and the same
trust key for signed pins. It first saves the current baseline. It leaves
keys, revocations, target approvals, usage records and audit logs untouched.
Rollback refuses to restore removed or unapproved tools or drop signatures.
For unsigned pins with an existing key, review and re-sign the original
baseline using the previous CLI before upgrading.
Use the matching CLI and review the restored definitions before restarting.`;

function directory(dir, label) {
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Expected a local ' + label + ' directory. Check for missing paths or links.');
  }
}

function regular(file, optional = false) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat && optional) return null;
  if (!stat?.isFile()) throw new Error('Expected a regular ' + path.basename(file) + ' file. Check for missing files or links.');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error('Migration requires regular files.');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}

function parsePins(bytes) {
  let doc;
  try { doc = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); } catch { /* avoid repeating file contents */ }
  if (!object(doc) || doc.version !== 1 || !object(doc.servers)
    || (doc.policyVersion != null && !/^rugsnare-\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(
      typeof doc.policyVersion === 'string' ? doc.policyVersion : ''))
    || Object.values(doc.servers).some(s => !object(s) || !object(s.tools))) {
    throw new Error('Invalid pin baseline. Restore a reviewed version of .rugsnare/pins.json before migrating.');
  }
  return doc;
}

function readBaseline(cwd) {
  directory(rugsnareDir(cwd), '.rugsnare');
  const bytes = regular(pinsPath(cwd));
  const signature = regular(pinsSigPath(cwd), true);
  let key = regular(pinsPubPath(cwd), true);
  const local = path.join(rugsnareDir(cwd), 'keys');
  if (!key && fs.lstatSync(local, { throwIfNoEntry: false })) {
    directory(local, '.rugsnare/keys');
    key = regular(path.join(local, 'ed25519.pub.pem'), true);
  }
  const verdict = verifyPinsFile(cwd, { bytes });
  if (verdict.status === 'unsigned') {
    throw new Error('Unsigned pins with an existing key. Review the original server definitions and re-sign with the trusted previous CLI before upgrading.');
  }
  if (verdict.status !== (signature ? 'ok' : 'nokey')) {
    throw new Error('Baseline integrity check failed. Verify pins.json, pins.sig and the trusted verification key before migrating.');
  }
  const pins = parsePins(bytes);
  const envelope = Buffer.from(JSON.stringify({
    version: 1, pins: bytes.toString('base64'), signature: signature?.toString('base64') ?? null
  }) + '\n');
  return { pins, key, bytes, signature, envelope, id: hash(envelope), verdict };
}

function saveBackup(cwd, current) {
  const dir = backups(cwd);
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })) fs.mkdirSync(dir, { mode: 0o700 });
  directory(dir, '.rugsnare/backups');
  const file = path.join(dir, current.id + '.json');
  try {
    const fd = fs.openSync(file, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, current.envelope);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
  } catch (error) {
    if (error.code !== 'EEXIST') throw new Error('Could not write the baseline backup. Check permissions and free space.');
  }
  if (!regular(file).equals(current.envelope)) {
    throw new Error('Backup integrity check failed. Preserve the existing file for inspection and recover a trusted copy.');
  }
  return current.id;
}

export function backupBaseline(cwd = process.cwd()) {
  return saveBackup(cwd, readBaseline(cwd));
}

function readBackup(cwd, id) {
  if (!digest(id)) throw new Error('Use the exact 64-character lowercase SHA-256 printed by rugsnare migrate backup.');
  directory(backups(cwd), '.rugsnare/backups');
  const data = regular(path.join(backups(cwd), id + '.json'));
  if (hash(data) !== id) throw new Error('Backup digest mismatch. Check the original SHA-256 and recover a trusted backup.');
  let doc;
  try { doc = JSON.parse(data); } catch { /* fixed message below */ }
  const blob = s => typeof s === 'string' && s.length > 0 && Buffer.from(s, 'base64').toString('base64') === s;
  if (!object(doc) || doc.version !== 1 || !blob(doc.pins) || !(doc.signature === null || blob(doc.signature))) {
    throw new Error('Unrecognized baseline backup. Use the original local migration backup.');
  }
  const bytes = Buffer.from(doc.pins, 'base64');
  return { pins: parsePins(bytes), bytes, signature: doc.signature && Buffer.from(doc.signature, 'base64') };
}

function rollback(cwd, id) {
  const current = readBaseline(cwd);
  const saved = readBackup(cwd, id);
  if (Boolean(saved.signature) !== Boolean(current.signature)) {
    throw new Error('Signature requirements changed. Rollback cannot add or remove a trust requirement.');
  }
  for (const [server, entry] of Object.entries(saved.pins.servers)) {
    const live = Object.hasOwn(current.pins.servers, server) && current.pins.servers[server].tools;
    for (const [name, pin] of Object.entries(entry.tools)) {
      if (pin?.approved === true && (!live || !Object.hasOwn(live, name) || live[name]?.approved !== true)) {
        throw new Error('Rollback would restore a removed or unapproved tool. Review the current access restrictions first.');
      }
    }
  }

  return install(cwd, current, stage => {
    fs.writeFileSync(pinsPath(stage), saved.bytes, { mode: 0o600 });
    if (saved.signature) {
      fs.writeFileSync(pinsSigPath(stage), saved.signature, { mode: 0o600 });
      fs.writeFileSync(pinsPubPath(stage), current.key, { mode: 0o600 });
    }
  }).backup;
}

// Only called after a complete, successful review. The previous trusted key
// must verify the staged signature. A signer cannot silently rotate that key.
export function commitMigration(cwd, pins, initial) {
  const current = readBaseline(cwd);
  if (initial && (!initial.bytes || !current.bytes.equals(initial.bytes) ||
      initial.verdict.status !== current.verdict.status ||
      initial.verdict.fingerprint !== current.verdict.fingerprint ||
      initial.verdict.keySource !== current.verdict.keySource)) {
    throw new Error('The baseline or key changed during discovery. Stop other writers and review again before migrating.');
  }
  return install(cwd, current, stage => {
    savePins({ ...pins, policyVersion: policyVersionFor() }, stage);
    if (process.platform !== 'win32') fs.chmodSync(pinsPath(stage), 0o600);
    if (current.signature) {
      let signed;
      try { signed = signPinsFile(stage, { signingCwd: cwd }); } catch { /* fixed message below */ }
      if (!signed) throw new Error('Migration requires the matching signing key. Run on the trusted machine that signed the previous baseline.');
      if (verifyPinsFile(stage).status !== 'ok') throw new Error('Migration requires a matching local signing and verification key pair.');
      fs.writeFileSync(pinsPubPath(stage), current.key);
      if (process.platform !== 'win32') fs.chmodSync(pinsSigPath(stage), 0o600);
    }
  });
}

function install(cwd, current, prepare) {
  // Verify a staged pair against the operator's current key. Keep staging on
  // the same filesystem for atomic per-file replacement. Stop writers first.
  const lock = path.join(rugsnareDir(cwd), 'migration.lock');
  try { fs.writeFileSync(lock, '', { flag: 'wx', mode: 0o600 }); }
  catch { throw new Error('Cannot lock the migration. Check permissions and confirm no writer is using .rugsnare/migration.lock.'); }
  let stage;
  try {
    stage = fs.mkdtempSync(path.join(rugsnareDir(cwd), '.migration-'));
    const temp = rugsnareDir(stage);
    fs.mkdirSync(temp, { mode: 0o700 });
    prepare(stage);
    const prepared = readBaseline(stage);
    if (Boolean(prepared.signature) !== Boolean(current.signature)) {
      throw new Error('Migration cannot change the signature requirements. Check the trusted key.');
    }
    const result = { backup: current.id, signed: Boolean(current.signature), rewritten: prepared.id !== current.id };
    const previous = saveBackup(cwd, current);
    const latest = readBaseline(cwd);
    if (latest.id !== previous || !sameKey(latest.key, current.key)) {
      throw new Error('The active baseline or key changed during migration. Stop other writers and check again.');
    }
    if (!result.rewritten) return result;
    // Leave the original signature in place until the very last rename. A
    // crash between the two renames leaves an invalid signature, never an
    // unsigned store that could be mistaken for a legacy installation.
    fs.writeFileSync(path.join(temp, 'before'), current.bytes, { mode: 0o600 });
    fs.renameSync(pinsPath(stage), pinsPath(cwd));
    if (current.signature) {
      try { fs.renameSync(pinsSigPath(stage), pinsSigPath(cwd)); }
      catch {
        try { fs.renameSync(path.join(temp, 'before'), pinsPath(cwd)); }
        catch { throw new Error('Migration interrupted. Keep proxies stopped and recover the previous baseline from backup ' + previous + '.'); }
        throw new Error('Could not replace the signature. Previous baseline restored. Check file permissions before retrying.');
      }
    }
    return result;
  } finally {
    try { if (stage) fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 }); }
    finally { fs.rmSync(lock, { force: true }); }
  }
}

function sameKey(first, second) {
  return first === second || Boolean(first && second && first.equals(second));
}

export function cmdMigrate(args, print = console.log, cwd = process.cwd()) {
  const [action, id, confirmation] = args;
  if (!args.length || (args.length === 1 && ['--help', '-h', 'help'].includes(action))) return print(help);
  if (action === 'check' && args.length === 1) {
    const { pins, signature } = readBaseline(cwd);
    const version = policyVersionFor();
    print([
      'Stored policy ' + (pins.policyVersion ?? 'unversioned') + '. Installed policy ' + version + '.',
      'Local servers ' + Object.keys(pins.servers).length + '. ' + (signature ? 'Signature verified.' : 'Unsigned baseline. Verify its origin independently.'),
      pins.policyVersion === version ? 'Policies match. Run rugsnare diff to review server changes.'
        : 'Policy review required. Run diff with the previous CLI and review the original server configuration before scanning with this CLI.',
      'This check contacts no servers. Stop proxies and run rugsnare migrate backup before rewriting pins.'
    ].join('\n'));
    return;
  }
  if (action === 'backup' && args.length === 1) {
    const saved = backupBaseline(cwd);
    return print('Baseline backup saved in .rugsnare/backups. Keep this SHA-256 separately.\n' + saved);
  }
  if (action === 'rollback' && args.length === 3 && confirmation === '--confirm') {
    const previous = rollback(cwd, id);
    return print('Baseline restored. Verify with the matching CLI before restarting proxies.\nPre-rollback backup SHA-256\n' + previous);
  }
  throw new Error('Use rugsnare migrate --help. Rollback requires the saved SHA-256 followed by --confirm.');
}
