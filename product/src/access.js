import fs from 'node:fs';
import { canonicalJson } from './hash.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { rpcError } from './diagnostics.js';
import { logEvent } from './events.js';
import { validateArgumentMode } from './argument-review.js';
import { validateCosmeticMode } from './presentation.js';
import { validateTargetMode } from './targets.js';
import { performance } from 'node:perf_hooks';
import { pinsPath, policyVersionFor } from './pins.js';
import { readVerifiedPins, verifyPinsFile } from './receipts.js';
import { readPolicyFile } from './revocations.js';

const own = (o, k) => o != null && Object.hasOwn(o, k);
const nameOk = n => typeof n === 'string' && n.length > 0 && n.length <= 1024;
const hashOk = h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h);
const only = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(k => keys.includes(k));

/** Opt-in restrictions, never permission grants. The profile is selected by
 * the trusted operator at process launch, never from MCP request metadata. */
export function prepareAccess({ cwd, server, mode, transport, accessProfile, approvalMaxAge, accessToken, allowUnsignedPins = false, targetMode, cosmeticMode, quarantineScope = 'tool', holdOnReturn = false, returnScope, argumentMode, guardTasks = false, guardInstructions = false, endpoint }) {
  if (typeof holdOnReturn !== 'boolean') throw new Error('holdOnReturn must be a boolean.');
  const verifiedRead = validateArgumentMode(argumentMode) === 'verified-read';
  if (returnScope !== undefined && verifiedRead) {
    throw new Error('Review durable returns against the original catalog. Use shadow argument review with --return-scope.');
  }
  const targetEnforced = validateTargetMode(targetMode) === 'enforce';
  const keepReviewed = validateCosmeticMode(cosmeticMode) === 'reviewed-text';
  if (returnScope !== undefined && keepReviewed) {
    throw new Error('Review durable returns against the original description. Use strict text comparison with --return-scope.');
  }
  if (!['tool', 'catalog'].includes(quarantineScope)) {
    throw new Error('Invalid quarantine scope. Use --quarantine-scope tool or catalog.');
  }
  if (typeof guardTasks !== 'boolean' || typeof guardInstructions !== 'boolean') throw new Error('Guard switches must be boolean.');
  const restricted = guardTasks || guardInstructions || quarantineScope === 'catalog' || accessProfile !== undefined || approvalMaxAge !== undefined || targetEnforced || keepReviewed || holdOnReturn || returnScope !== undefined || verifiedRead;
  if (!restricted) {
    if (accessToken !== undefined) throw new Error('Access token requires an access profile');
    const { pins, verdict } = readVerifiedPins(cwd, { allowUnsignedPins });
    return { pins, signed: verdict.status === 'ok', restricted, check: () => null, authenticate: () => true };
  }
  if (mode !== 'enforce') throw new Error('Access restrictions require enforce mode. Set --mode enforce after reviewing the tool pins.');
  if (allowUnsignedPins) throw new Error('Access restrictions require signed pins; unsigned override not allowed');
  const pinError = 'Access restrictions require a valid signed pin store. Verify .rugsnare/pins.json and its signature. For initial setup review the catalog, run rugsnare receipts sign, then rugsnare scan.';
  let bytes;
  try { bytes = fs.readFileSync(pinsPath(cwd)); } catch { throw new Error(pinError); }
  if (verifyPinsFile(cwd, { bytes }).status !== 'ok') throw new Error(pinError);
  // Parse the exact bytes that were verified, not a second read of pins.json.
  const pins = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  if (pins.policyVersion !== policyVersionFor()) {
    throw new Error('Access restrictions require the current verifier policy. Run rugsnare migrate check and review the baseline first.');
  }
  if (guardTasks || guardInstructions) {
    const sp = own(pins.servers, server) && pins.servers[server];
    if (!sp?.cmd || !endpoint || canonicalJson(endpoint) !== canonicalJson(sp.cmd))
      throw new Error('Guards require the original signed endpoint for this server.');
    if (guardInstructions && sp.instructionsHash !== null && !hashOk(sp.instructionsHash))
      throw new Error('Guard requires a reviewed instructions pin. Use change inspect and review instructions first.');
  }
  let ttl;
  if (approvalMaxAge !== undefined) {
    if (!Number.isSafeInteger(approvalMaxAge) || approvalMaxAge < 1 || approvalMaxAge > 31536000)
      throw new Error('Approval max age must be an integer number of seconds (1–31536000)');
    ttl = approvalMaxAge * 1000;
  }
  let allowed = null, tokenHash = null;
  if (accessProfile !== undefined) {
    if (!nameOk(accessProfile)) throw new Error('Invalid access profile');
    let data, doc;
    try { data = readPolicyFile(path.join(cwd, '.rugsnare', 'access-profiles.json')); }
    catch { throw new Error('Cannot read .rugsnare/access-profiles.json. Check permissions and use a regular local file up to 1 MiB.'); }
    try { doc = JSON.parse(data); }
    catch { throw new Error('Invalid JSON in .rugsnare/access-profiles.json. Check the file syntax before restarting.'); }
    if (!only(doc, ['version','profiles']) || doc.version !== 1 || !only(doc.profiles,Object.keys(doc.profiles ?? {})) ||
        !own(doc.profiles, accessProfile)) throw new Error('Access profile not found or invalid. Check --access-profile and the version 1 profiles in .rugsnare/access-profiles.json.');
    allowed = new Set();
    const entries = doc.profiles[accessProfile];
    if (!Array.isArray(entries) || entries.length > 10000) throw new Error('Invalid access profile entries. Provide an array with up to 10000 entries in .rugsnare/access-profiles.json.');
    for (const entry of entries) {
      if (!only(entry, ['server','tools']) || !nameOk(entry.server) || !Array.isArray(entry.tools) ||
          entry.tools.length > 10000 || entry.tools.some(t => !nameOk(t))) throw new Error('Invalid access profile entry. Each entry needs a server name and an array of tool names.');
      if (entry.server === server) for (const tool of entry.tools) allowed.add(tool);
      if (allowed.size > 10000) throw new Error('Access profile exceeds tool limit');
    }
    if (transport === 'http') {
      if (typeof accessToken !== 'string' || !/^[a-f0-9]{64}$/.test(accessToken))
        throw new Error('HTTP access profile requires a distinct 32-byte random token (64 lowercase hex characters)');
      tokenHash = crypto.createHash('sha256').update(accessToken).digest();
    } else if (accessToken !== undefined) throw new Error('Access token is only used for HTTP profiles');
  } else if (accessToken !== undefined) throw new Error('Access token requires an access profile');
  const serverPin = own(pins.servers, server) ? pins.servers[server] : undefined;
  // Parse immutable, signed timestamps once. Re-evaluate the deadline
  // against the clock on every request, including after clock changes.
  const approved = new Map();
  for (const [name, pin] of Object.entries(serverPin?.tools ?? {})) {
    if (pin?.approved !== true || !hashOk(pin.hash)) continue;
    const time = ttl !== undefined && typeof pin.pinnedAt === 'string' ? Date.parse(pin.pinnedAt) : NaN;
    approved.set(name, Number.isFinite(time) && new Date(time).toISOString() === pin.pinnedAt ? time : NaN);
  }
  let wall = Date.now();
  const start = wall, mono = performance.now();
  function check(message) {
    const calls = (Array.isArray(message) ? message : [message]).filter(m => m?.method === 'tools/call');
    if (!calls.length) return null;
    // A backwards wall-clock adjustment cannot extend a grant during a session.
    if (ttl !== undefined) wall = Math.max(wall, Date.now(), start + performance.now() - mono);
    for (const call of calls) {
      const tool = typeof call.params?.name === 'string' ? call.params.name : null;
      const stamp = approved.get(tool);
      let reason = allowed && !allowed.has(tool) ? 'profile-denied' : stamp === undefined ? 'no-signed-approval' : null;
      if (!reason && ttl !== undefined) {
        if (!Number.isFinite(stamp) || stamp > wall)
          reason = 'invalid-approval-time';
        else if (wall - stamp >= ttl) reason = 'approval-expired';
      }
      if (reason) return { tool, reason };
    }
    return null;
  }
  function authenticate(header) {
    if (!tokenHash) return true;
    if (typeof header !== 'string' || !/^Bearer [a-f0-9]{64}$/.test(header)) return false;
    return crypto.timingSafeEqual(tokenHash, crypto.createHash('sha256').update(header.slice(7)).digest());
  }
  return { pins, signed: true, restricted, check, authenticate, profile: accessProfile ?? null };
}

// A protected call can wait on another writer's checkpoint. Recheck the
// emergency state and the deadline afterwards, before consuming a target use.
export function recheckAccess(msg, { checkRevocation, access, server, transport, mode, proxySessionId, cwd }) {
  if (msg?.method !== 'tools/call') return;
  const revoked = checkRevocation(msg);
  const denial = revoked || access.check(msg);
  if (!denial) return;
  logEvent({ kind: revoked ? 'revocation-block' : 'access-block', server, transport, mode,
    proxySessionId, status: 'blocked', phase: 'pre-dispatch', ...denial }, cwd);
  return rpcError(denial.reason);
}
