import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonicalJson } from './hash.js';
import { pinsPath, policyVersionFor } from './pins.js';
import { keyFingerprint, loadPrivateKey, pinsPubPath, verifyPinsFile } from './receipts.js';
import { logEvent } from './events.js';
import { rpcError } from './diagnostics.js';

// A signed restriction on an explicit argument, never a grant to call a tool.
// The executor must honor the checked ID. Hidden backend state is not observable.
const own = (o, k) => o != null && Object.hasOwn(o, k);
const record = o => o != null && typeof o === 'object' && !Array.isArray(o);
const exact = (o, keys) => record(o) && Object.keys(o).length === keys.length && keys.every(k => own(o, k));
const validName = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(s);
const validId = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:@/-]{0,255}$/.test(s);
const validContext = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(s);
const file = cwd => path.join(cwd, '.rugsnare', 'targets.json');
const marker = (cwd, row) => path.join(cwd, '.rugsnare', 'target-uses', row.grant);
const signable = bindings => Buffer.from('RugSnare target restrictions v1\n' + canonicalJson(bindings));
const setup = 'Only an operator should run rugsnare target approve for a verified destination. Preserve any --context and --once restrictions, then restart the proxy.';
const invalid = 'Target approvals are invalid or unreadable. Restore the signed .rugsnare/targets.json and its trusted verification key.';
const pinHelp = 'Target approval needs a verified signed pin store. Review the catalog, initialize the local key with rugsnare receipts sign and sign the reviewed baseline with rugsnare scan.';

export function validateTargetMode(value = 'off') {
  if (!['off','observe','enforce'].includes(value)) throw new Error('Invalid target mode. Choose off, observe (warn) or enforce (block mismatches).');
  return value;
}

function readBounded(filename, limit = 1024 * 1024, scratch) {
  // Avoid following a final symlink or blocking on a FIFO. The operator owns
  // the parent directories, verification keys and consumption markers.
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | (fs.constants.O_NOFOLLOW || 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) throw new Error(invalid);
    // Only the synchronous runtime checks pass scratch space. A stored
    // snapshot must always own its bytes independently of later reads.
    const length = stat.size + 1;
    const buf = scratch?.length >= length ? scratch : Buffer.alloc(length);
    let at = 0;
    while (at < length) {
      const n = fs.readSync(fd, buf, at, length - at, null);
      if (!n) break;
      at += n;
    }
    if (at !== stat.size) throw new Error(invalid);
    return buf.subarray(0, at);
  } finally { fs.closeSync(fd); }
}

function reviewed(cwd) {
  try {
    const bytes = fs.readFileSync(pinsPath(cwd));
    const verified = verifyPinsFile(cwd, {bytes});
    if (verified.status !== 'ok') throw new Error(pinHelp);
    const keyFile = verified.keySource === 'committed' ? pinsPubPath(cwd) : path.join(cwd,'.rugsnare','keys','ed25519.pub.pem');
    const pem = fs.readFileSync(keyFile);
    const key = crypto.createPublicKey(pem);
    if (key.asymmetricKeyType !== 'ed25519' || keyFingerprint(pem) !== verified.fingerprint) throw new Error(pinHelp);
    return { key, pins: JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) };
  } catch { throw new Error(pinHelp); }
}

function contract(pins, server, tool) {
  const sp = own(pins?.servers, server) && pins.servers[server];
  const pin = own(sp?.tools, tool) && sp.tools[tool];
  if (!pin || pin.approved !== true || !/^[a-f0-9]{64}$/.test(pin.hash)) return null;
  // Renew only for a material baseline change. A review timestamp is not an identity.
  const selected = { hash:pin.hash, outputHash:pin.outputHash ?? null, annotations:pin.annotations ?? null,
    route:pin.route ?? null, cmd:sp.cmd ?? null };
  return crypto.createHash('sha256').update(canonicalJson(selected)).digest('hex');
}

function readStore(cwd, key, initial = false) {
  let bytes;
  try { bytes = readBounded(file(cwd)); }
  catch (err) {
    if (err.code === 'ENOENT' && initial) return { bindings:[], bytes:null };
    if (err.code === 'ENOENT') throw new Error('No signed target approvals found. ' + setup);
    throw new Error(invalid);
  }
  return verifyStore(bytes, key);
}

function verifyStore(bytes, key) {
  try {
    const doc = JSON.parse(bytes.toString('utf8'));
    if (!exact(doc,['version','bindings','signature']) || doc.version !== 1 || !Array.isArray(doc.bindings)
      || typeof doc.signature !== 'string' || !/^[a-f0-9]{128}$/.test(doc.signature)
      || !crypto.verify(null, signable(doc.bindings), key, Buffer.from(doc.signature,'hex'))) throw new Error(invalid);
    const seen = new Set();
    for (const b of doc.bindings) {
      if (!exact(b,['server','tool','argument','target','context','once','contract','grant'])
        || ![b.server,b.tool,b.argument].every(validName) || !validId(b.target)
        || (b.context !== null && !validContext(b.context)) || typeof b.once !== 'boolean'
        || typeof b.contract !== 'string' || !/^[a-f0-9]{64}$/.test(b.contract)
        || typeof b.grant !== 'string' || !/^[a-f0-9]{32}$/.test(b.grant)) throw new Error(invalid);
      const id = b.server + '/' + b.tool;
      if (seen.has(id)) throw new Error(invalid);
      seen.add(id);
    }
    return { bindings:doc.bindings, bytes };
  } catch { throw new Error(invalid); }
}

export function approveTarget({cwd=process.cwd(),server,tool,argument,target,context=null,once=false}) {
  if (![server,tool,argument].every(validName) || !validId(target) || typeof once !== 'boolean' ||
      (context !== null && !validContext(context))) {
    throw new Error('Invalid target approval. Use simple names, a stable non-secret string ID and an optional context name. See rugsnare target --help.');
  }
  const {key,pins} = reviewed(cwd);
  if (pins.policyVersion !== policyVersionFor()) throw new Error('Target approval requires the current verifier policy. Run rugsnare migrate check and review the baseline first.');
  const digest = contract(pins,server,tool);
  if (!digest) throw new Error('No approved signed tool with that name on this server. Check rugsnare diff and review the tool before binding a target.');
  const fields = pins.servers[server].tools[tool].inputSchema?.properties;
  if (!record(fields) || !own(fields,argument) || fields[argument]?.type !== 'string') {
    throw new Error('The approved input schema must declare the target argument as a top-level string. Select an explicit ID field supported by the tool.');
  }
  let secret;
  try { secret = loadPrivateKey(cwd); } catch { /* report a safe local error below */ }
  if (!secret || secret.asymmetricKeyType !== 'ed25519' || !crypto.createPublicKey(secret).equals(key)) {
    throw new Error('The matching signing key is unavailable. Approve on the trusted machine that signed the tool pins.');
  }
  // Serialize competing operator updates. Fail explicitly instead of dropping
  // a different tool restriction when two commands read the same old file.
  const lock = file(cwd) + '.lock';
  try { fs.writeFileSync(lock, '', {flag:'wx',mode:0o600}); }
  catch { throw new Error('Cannot lock target approvals. Check folder permissions or wait for the other approval to finish. Inspect a stale targets.json.lock before removing it.'); }
  const tmp = file(cwd) + '.' + crypto.randomUUID();
  try {
    const prior = readStore(cwd,key,true);
    const bindings = prior.bindings.filter(b => b.server !== server || b.tool !== tool);
    bindings.push({server,tool,argument,target,context,once,contract:digest,grant:crypto.randomBytes(16).toString('hex')});
    const signature = crypto.sign(null,signable(bindings),secret).toString('hex');
    const bytes = Buffer.from(JSON.stringify({version:1,bindings,signature},null,2)+'\n');
    if (bytes.length > 1024*1024) throw new Error('Target approvals exceed 1 MiB. Split this deployment into smaller operator directories.');
    try {
      fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});
      fs.renameSync(tmp,file(cwd));
    } catch { throw new Error('Cannot save .rugsnare/targets.json. Check the operator directory permissions and free space.'); }
    logEvent({kind:'target-approval',server,tool,once,scope:context?'argument-and-context':'argument'},cwd);
  } finally {
    fs.rmSync(tmp,{force:true});
    fs.rmSync(lock,{force:true});
  }
}

function used(cwd, row) {
  if (!row.once) return false;
  try { fs.lstatSync(marker(cwd,row)); return true; }
  catch (err) { if (err.code === 'ENOENT') return false; throw new Error('Cannot check the target usage record. Check .rugsnare/target-uses permissions.'); }
}

export function listTargets(cwd=process.cwd()) {
  const {key,pins} = reviewed(cwd);
  return readStore(cwd,key,true).bindings.map(row => {
    const {server,tool,argument,target,context,once} = row;
    const stale = contract(pins,server,tool) !== row.contract;
    return {server,tool,argument,target,context,once,used:used(cwd,row),...(stale && {stale:true})};
  });
}

export const targetReasons = {
  'target-endpoint':['The proxy endpoint differs from the signed server configuration.', 'Check --name, the command and its arguments or the server URL. Review the endpoint before restarting.'],
  'target-missing':['The call has no usable destination ID.', 'Supply the approved string ID in the named argument. Do not rely on a default workspace.'],
  'target-changed':['The destination differs from the approved ID.', 'Check the destination and active context with the operator. ' + setup],
  'target-unavailable':['The trusted target context is missing or invalid.', 'Restore the operator context file under .rugsnare/contexts and verify its current target.'],
  'target-stale':['The target approval belongs to another tool contract.', 'Check rugsnare diff. ' + setup],
  'target-state-changed':['Target approvals changed or became unreadable during this session.', 'Verify the signed approvals with rugsnare target list and restart the proxy.'],
  'target-consumed':['This single-use target approval was already consumed.', 'Check the previous outcome before requesting a fresh approval. Repeating a write can apply it twice.'],
  'target-use-unavailable':['RugSnare cannot reserve the single-use approval.', 'Check .rugsnare/target-uses permissions and storage. Verify the last outcome before retrying.'],
};

function assess(cwd, row, args, stale, enforce, contextPath, scratch) {
  if (stale) return 'target-stale';
  if (!record(args) || !own(args,row.argument) || !validId(args[row.argument])) return 'target-missing';
  if (args[row.argument] !== row.target) return 'target-changed';
  if (row.context !== null) {
    try {
      const raw = readBounded(contextPath ?? path.join(cwd,'.rugsnare','contexts',row.context+'.json'),4096,scratch);
      const state = JSON.parse(raw.toString('utf8'));
      if (!exact(state,['version','target']) || state.version !== 1 || !validId(state.target)) return 'target-unavailable';
      if (state.target !== row.target) return 'target-changed';
    } catch { return 'target-unavailable'; }
  }
  if (row.once) {
    try {
      if (!enforce) return used(cwd,row) ? 'target-consumed' : null;
      // Reserve before transport submission, even if an upstream error follows.
      // Exclusive create arbitrates between all proxies using this local store.
      const dest = marker(cwd,row);
      fs.mkdirSync(path.dirname(dest),{recursive:true, mode:0o700});
      fs.writeFileSync(dest,'',{flag:'wx',mode:0o600});
    } catch (err) {
      // A file in place of the usage directory is a storage error, not
      // evidence that this particular approval was spent.
      if (err.code === 'EEXIST') {
        try { if (used(cwd,row)) return 'target-consumed'; } catch { /* unreadable */ }
      }
      return 'target-use-unavailable';
    }
  }
  return null;
}

// Read-only preflight for a row from listTargets(). Never reserve a use.
export function inspectTarget(cwd, row) {
  return assess(cwd, { ...row, once: false }, { [row.argument]: row.target }, row.stale, false)
    ?? (row.used ? 'target-consumed' : null);
}

/** Instantiate before ensureServer can update the in-memory server metadata. */
export function prepareTargets({cwd=process.cwd(),server,mode,targetMode,pins,transport,proxySessionId,endpoint,
                                warn = s => process.stderr.write(s+'\n')}) {
  const setting = validateTargetMode(targetMode);
  if (setting === 'off') return {check:()=>null};
  const enforce = setting === 'enforce';
  if (enforce && mode !== 'enforce') throw new Error('Target enforcement requires --mode enforce. Check both runtime settings.');
  const trusted = reviewed(cwd);
  if (trusted.pins.policyVersion !== policyVersionFor()) throw new Error('Target checks require the current verifier policy. Run rugsnare migrate check and review the baseline first.');
  const snapshot = readStore(cwd,trusted.key);
  const rules = new Map(snapshot.bindings.filter(b => b.server === server).map(b=>[b.tool,b]));
  if (!rules.size) throw new Error('No target approvals for this server. Check the server name. ' + setup);
  const expected = trusted.pins.servers[server]?.cmd;
  // Programmatic streams may have no command metadata. The CLI supplies the
  // launch tuple before spawning and the HTTP proxy supplies its actual URL.
  if (expected && (!endpoint || canonicalJson(expected) !== canonicalJson(endpoint))) {
    const text = targetReasons['target-endpoint'].join(' ');
    if (enforce) throw new Error('[target-endpoint] ' + text);
    if (transport) {
      warn('[rugsnare] [target-endpoint] Warning only. ' + text);
      logEvent({kind:'target-warning', server, transport, mode, proxySessionId,
        reason:'target-endpoint',status:'warning',targetMode:setting},cwd);
    }
  }
  const stale = new Set();
  const contextPaths = new Map();
  for (const row of rules.values()) {
    if (row.contract !== contract(pins,server,row.tool) || row.contract !== contract(trusted.pins,server,row.tool)) stale.add(row.tool);
    if (row.context !== null) contextPaths.set(row.tool, path.join(cwd,'.rugsnare','contexts',row.context+'.json'));
  }
  const storePath = file(cwd);
  const scratch = Buffer.alloc(Math.max(snapshot.bytes.length + 1, 4097));
  const invalidated = new Set();
  function check(message) {
    const calls = Array.isArray(message) ? message : [message];
    for (const call of calls) {
      if (call?.method !== 'tools/call') continue;
      const tool = call.params?.name;
      const row = rules.get(tool);
      if (!row) continue;
      let reason;
      try {
        const bytes = readBounded(storePath, 1024 * 1024, scratch);
        if (!bytes.equals(snapshot.bytes)) {
          // A change for another tool does not invalidate this tool's approval.
          // Verify exactly the bytes seen at this boundary, without reopening.
          const live = verifyStore(bytes,trusted.key).bindings.find(b=>b.server===server && b.tool===tool);
          if (!live || canonicalJson(live) !== canonicalJson(row)) reason = 'target-state-changed';
        }
      } catch { reason = 'target-state-changed'; }
      // A replacement or unreadable store cannot quietly reactivate an old
      // permission if someone subsequently restores an earlier signed copy.
      if (reason) invalidated.add(tool);
      if (invalidated.has(tool)) reason = 'target-state-changed';
      reason ||= assess(cwd,row,call.params.arguments,stale.has(tool),enforce,contextPaths.get(tool),scratch);
      const status = !reason ? 'matched' : enforce ? 'blocked' : 'warning';
      const meta = {kind:'target-'+(status==='blocked'?'block':status),server,tool,mode,transport,proxySessionId,
        targetMode:setting,reason:reason ?? 'target-matched',status,once:row.once,argument:row.argument};
      if (!reason) { logEvent(meta,cwd); continue; }
      const [detail,action] = targetReasons[reason];
      const cause = reason === 'target-changed'
        ? (call.params.arguments[row.argument] === row.target
          ? 'The trusted context now points to a different destination.'
          : 'The requested destination differs from the approved ID.')
        : detail;
      const message = (enforce ? 'Target check blocked this call. ' : 'Target warning only. ') +
        cause + ' Checked argument ' + row.argument + '.';
      const error = rpcError(reason,{message,action,outcome:status});
      logEvent({...meta,action},cwd);
      if (enforce) return error;
      try { warn('[rugsnare] ' + server + '/' + tool + ' ' + error.message); } catch { /* a warning cannot block */ }
    }
    return null;
  }
  return {check};
}
