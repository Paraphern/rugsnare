import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonicalJson } from './hash.js';
import { policyVersionFor } from './pins.js';
import { readPolicyFile } from './revocations.js';
import { readVerifiedPins, keyFingerprint, loadPrivateKey } from './receipts.js';

// A deny-only record. A review can release a hold, never create an approval.
// The operator owns the launch arguments, checkpoint directory and key files.
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const hash = value => digest(canonicalJson(value));
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 1024;
const sequence = n => Number.isSafeInteger(n) && n >= 0;
const unavailable = 'Return state is missing, damaged or stale. Check the scope and restore the latest state and checkpoint together. Only use returns init for a new scope.';
const expired = 'No fresh matching return to review. Finish tools/list on the current signed pins and run returns list again.';

function locations({ cwd, server, scope, accessProfile = null }) {
  if (!id(server) || typeof scope !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(scope)
      || (accessProfile !== null && !id(accessProfile))) {
    throw new Error('Specify a server and a simple non-secret return scope of up to 128 characters.');
  }
  const key = hash({ server, scope, accessProfile });
  const dir = path.join(cwd, '.rugsnare');
  const external = process.env.RUGSNARE_RETURN_CHECKPOINT_DIR;
  if (external !== undefined && !path.isAbsolute(external)) {
    throw new Error('RUGSNARE_RETURN_CHECKPOINT_DIR must be an absolute operator-controlled directory.');
  }
  return {
    key,
    store: path.join(dir, 'returns', key + '.json'),
    checkpoint: path.join(external ?? path.join(dir, 'return-checkpoints'), key + '.head'),
  };
}

function baseline(cwd, server, operator = false) {
  const { pins, verdict, bytes } = readVerifiedPins(cwd);
  if (verdict.status !== 'ok' || pins.policyVersion !== policyVersionFor()
      || !Object.hasOwn(pins.servers, server) || !pins.servers[server]?.tools) {
    throw new Error('Return tracking needs current signed pins for the selected server.');
  }
  const cmd = pins.servers[server].cmd;
  const stdio = typeof cmd?.command === 'string' && cmd.command && Array.isArray(cmd.args)
    && cmd.args.every(arg => typeof arg === 'string');
  const http = typeof cmd?.url === 'string' && cmd.url;
  if (!cmd || !(stdio || http) || (stdio && http)) {
    throw new Error('Return tracking needs a signed endpoint. Review the server command or URL and scan it first.');
  }
  if (operator) {
    const secret = loadPrivateKey(cwd);
    if (!secret || keyFingerprint(crypto.createPublicKey(secret).export({ type: 'spki', format: 'pem' })) !== verdict.fingerprint) {
      throw new Error('Initialize or review returns on the trusted machine with the matching operator signing key.');
    }
  }
  return { signer: verdict.fingerprint, serverPin: pins.servers[server], revision: digest(bytes) };
}

function contract(trusted, name) {
  const sp = trusted.serverPin;
  const pin = Object.hasOwn(sp.tools, name) && sp.tools[name];
  if (!pin || pin.approved !== true || !hex(pin.hash)) return null;
  // Include all signed fields, including output, annotations, route and the
  // review timestamp. An identical hash alone cannot release a restriction.
  return hash({ endpoint: sp.cmd, pin, policy: policyVersionFor() });
}

function syncDirectory(directory) {
  if (process.platform === 'win32') return; // Windows does not support fsync on directories.
  const fd = fs.openSync(directory, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

// A Windows directory can briefly remain pending deletion even after its
// owner closed it. Retry only the individual operation, never the transaction,
// and never remove another writer's lock or infer a successful replacement.
function busy(error) {
  return error.code === 'EBUSY' || (process.platform === 'win32' &&
    (error.code === 'EPERM' || error.code === 'EACCES'));
}
const waitSlot = new Int32Array(new SharedArrayBuffer(4));
function retryBusy(operation) {
  for (let attempt=0; ; attempt++) {
    try { return operation(); }
    catch (error) {
      if (!busy(error) || attempt >= 4) throw error;
      Atomics.wait(waitSlot, 0, 0, 5 * (2 ** attempt));
    }
  }
}

function replace(file, bytes) {
  const temp = file + '.' + crypto.randomUUID();
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    retryBusy(() => fs.renameSync(temp, file));
    syncDirectory(path.dirname(file));
  } finally { fs.rmSync(temp, { force: true }); }
}

function directory(dir, create) {
  if (create) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(unavailable);
}

function read(files, signer) {
  try {
    const bytes = readPolicyFile(files.store);
    if (readPolicyFile(files.checkpoint) !== digest(bytes) + '\n') throw new Error();
    const doc = JSON.parse(bytes);
    if (doc.version !== 1 || doc.key !== files.key || doc.signer !== signer || !hex(doc.instance)
        || !sequence(doc.revision) || !Array.isArray(doc.rows) || doc.rows.length > 10000) throw new Error();
    const names = new Set();
    for (const row of doc.rows) {
      if (!id(row.tool) || names.has(row.tool) || typeof row.held !== 'boolean' || typeof row.absent !== 'boolean'
          || !sequence(row.reviewed) || row.reviewed > doc.revision
          || !(row.contract === null || hex(row.contract))
          || !(row.observedAt === null || sequence(row.observedAt))) throw new Error();
      names.add(row.tool);
    }
    return doc;
  } catch { throw new Error(unavailable); }
}

// Competing writers re-read the most recent record under the same lock.
// A crash during either replacement leaves a lock or a mismatched checkpoint.
// Never break a possibly live writer's lock or treat a failed save as success.
function transaction(files, signer, update, init = false) {
  directory(path.dirname(files.store), init);
  directory(path.dirname(files.checkpoint), init);
  const lock = files.checkpoint + '.lock';
  const until = performance.now() + 500;
  while (true) {
    try { fs.mkdirSync(lock, { mode: 0o700 }); break; }
    catch (error) {
      if ((error.code !== 'EEXIST' && !busy(error)) || performance.now() >= until) {
        throw new Error('Cannot lock return state. Check for another writer or an interrupted update before recovery.', { cause: error });
      }
      Atomics.wait(waitSlot, 0, 0, 10);
    }
  }
  let writing = false;
  try {
    if (init && [files.store, files.checkpoint].some(f => fs.lstatSync(f, { throwIfNoEntry: false }))) {
      throw new Error('Return state or checkpoint already exists. Refusing to replace previous denials.');
    }
    const doc = init ? { version: 1, key: files.key, signer, instance: crypto.randomBytes(32).toString('hex'),
      revision: 0, rows: [] } : read(files, signer);
    if (update(doc) || init) {
      writing = true;
      syncDirectory(path.dirname(files.checkpoint));
      doc.revision++;
      const bytes = JSON.stringify(doc) + '\n';
      if (doc.rows.length > 10000 || Buffer.byteLength(bytes) > 1024 * 1024 || !sequence(doc.revision)) {
        throw new Error('Return state exceeds local limits. Preserve the checkpoint and review the scope.');
      }
      replace(files.store, bytes);
      replace(files.checkpoint, digest(bytes) + '\n');
      writing = false;
    }
    return doc;
  } finally {
    if (!writing) retryBusy(() => fs.rmdirSync(lock));
  }
}

function confirmation(doc, row, trusted) {
  if (!row?.held || !row.contract || row.contract !== contract(trusted, row.tool) || row.observedAt === null) return;
  const age = Date.now() - row.observedAt;
  if (age < 0 || age > 300000) return;
  return hash({ instance: doc.instance, scope: doc.key, revision: doc.revision, row });
}

export function manageReturns({ action, cwd = process.cwd(), server, scope, accessProfile = null, tool, confirm }) {
  if (!['init', 'list', 'review'].includes(action)) throw new Error('Choose returns init, list or review.');
  const files = locations({ cwd, server, scope, accessProfile });
  const trusted = baseline(cwd, server, action !== 'list');
  const doc = transaction(files, trusted.signer, current => {
    if (action !== 'review') return false;
    const row = current.rows.find(entry => entry.tool === tool);
    if (!hex(confirm) || confirmation(current, row, trusted) !== confirm ||
        baseline(cwd, server).revision !== trusted.revision) throw new Error(expired);
    row.held = false;
    row.reviewed = current.revision + 1;
    row.observedAt = null;
    return true;
  }, action === 'init');
  return { version: 1, server, scope, accessProfile, revision: doc.revision, tools: doc.rows.map(row => {
    const token = confirmation(doc, row, trusted);
    return { tool: row.tool, held: row.held, reviewable: Boolean(token),
      ...(token && { confirm: token, contract: row.contract, observedAt: new Date(row.observedAt).toISOString() }) };
  }) };
}

export function openReturnStore({ cwd = process.cwd(), server, scope, accessProfile, endpoint, serverPin }) {
  const files = locations({ cwd, server, scope, accessProfile });
  const trusted = baseline(cwd, server);
  const expected = canonicalJson(trusted.serverPin.cmd);
  if (canonicalJson(endpoint) !== expected || (serverPin && (canonicalJson(serverPin.cmd) !== expected
      || canonicalJson(serverPin.tools) !== canonicalJson(trusted.serverPin.tools)))) {
    throw new Error('Return tracking requires the signed server endpoint and tool pins. Review the launch configuration.');
  }
  const initial = transaction(files, trusted.signer, () => false);
  const reviews = new Map(initial.rows.map(row => [row.tool, row.reviewed]));
  let high = initial.revision;
  let started = high;
  function run(update) {
    const result = transaction(files, trusted.signer, doc => {
      if (doc.instance !== initial.instance || doc.revision < high ||
          baseline(cwd, server).revision !== trusted.revision) throw new Error(unavailable);
      return update(doc);
    });
    high = result.revision;
    return result;
  }

  function begin() {
    // A previous review token cannot survive an unfinished rediscovery.
    started = run(doc => {
      for (const row of doc.rows) row.observedAt = null;
      // Advance the generation even when there was no token. A competing
      // process may already be awaiting a reply from an older catalog.
      return true;
    }).revision;
  }

  function observe(matches, allowReview = true) {
    const returning = new Set();
    const result = run(doc => {
      const current = new Map(doc.rows.map(row => [row.tool, row]));
      for (const [tool, match] of matches) {
        if (match && !current.has(tool) && contract(trusted, tool)) {
          current.set(tool, { tool, held: false, absent: false, reviewed: 0, contract: null, observedAt: null });
        }
      }
      for (const row of current.values()) {
        const live = matches.get(row.tool) === true ? contract(trusted, row.tool) : null;
        if (!matches.has(row.tool)) {
          row.absent = true;
          row.held = true;
        } else if (started === doc.revision) {
          if (row.absent && live) returning.add(row.tool);
          row.absent = false;
        }
        // A re-list that began before another writer's update cannot supply
        // affirmative review evidence or undo a newer negative observation.
        if (started === doc.revision || !live) row.contract = live;
        row.observedAt = allowReview && started === doc.revision && row.held && live ? Date.now() : null;
      }
      doc.rows = [...current.values()];
      return true;
    });
    started = result.revision;
    return { rows: result.rows, returning };
  }

  function inspect(tool) {
    const row = run(() => false).rows.find(record => record.tool === tool);
    if (row?.held || (row?.reviewed ?? 0) !== (reviews.get(tool) ?? 0)) return 'tool-returned';
    if (!row?.contract || row.contract !== contract(trusted, tool)) return 'catalog-unavailable';
  }

  return { initial: initial.rows, begin, observe, inspect };
}
