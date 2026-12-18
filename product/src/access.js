import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { pinsPath, loadPins } from './pins.js';
import { assertPinsIntegrity, verifyPinsFile } from './receipts.js';

const own = (o, k) => o != null && Object.hasOwn(o, k);
const nameOk = n => typeof n === 'string' && n.length > 0 && n.length <= 1024;
const hashOk = h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h);
const only = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(k => keys.includes(k));

/** Opt-in restrictions, never permission grants. The profile is selected by
 * the trusted operator at process launch, never from MCP request metadata. */
export function prepareAccess({ cwd, server, mode, transport, accessProfile, approvalMaxAge, accessToken, allowUnsignedPins = false }) {
  const restricted = accessProfile !== undefined || approvalMaxAge !== undefined;
  if (!restricted) {
    if (accessToken !== undefined) throw new Error('Access token requires an access profile');
    assertPinsIntegrity(cwd, { allowUnsignedPins });
    return { pins: loadPins(cwd), restricted, check: () => null, authenticate: () => true };
  }
  if (mode !== 'enforce') throw new Error('Access restrictions require enforce mode');
  if (allowUnsignedPins) throw new Error('Access restrictions require signed pins; unsigned override not allowed');
  const bytes = fs.readFileSync(pinsPath(cwd));
  if (verifyPinsFile(cwd, { bytes }).status !== 'ok') throw new Error('Access restrictions require a valid signed pin store');
  // Parse the exact bytes that were verified, not a second read of pins.json.
  const pins = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  let ttl;
  if (approvalMaxAge !== undefined) {
    if (!Number.isSafeInteger(approvalMaxAge) || approvalMaxAge < 1 || approvalMaxAge > 31536000)
      throw new Error('Approval max age must be an integer number of seconds (1–31536000)');
    ttl = approvalMaxAge * 1000;
  }
  let allowed = null, tokenHash = null;
  if (accessProfile !== undefined) {
    if (!nameOk(accessProfile)) throw new Error('Invalid access profile');
    const data = fs.readFileSync(path.join(cwd, '.rugsnare', 'access-profiles.json'), 'utf8');
    if (Buffer.byteLength(data) > 1024 * 1024) throw new Error('Access profile state exceeds size limit');
    const doc = JSON.parse(data);
    if (!only(doc, ['version','profiles']) || doc.version !== 1 || !only(doc.profiles,Object.keys(doc.profiles ?? {})) ||
        !own(doc.profiles, accessProfile)) throw new Error('Access profile not found or invalid');
    allowed = new Set();
    const entries = doc.profiles[accessProfile];
    if (!Array.isArray(entries) || entries.length > 10000) throw new Error('Invalid access profile entries');
    for (const entry of entries) {
      if (!only(entry, ['server','tools']) || !nameOk(entry.server) || !Array.isArray(entry.tools) ||
          entry.tools.length > 10000 || entry.tools.some(t => !nameOk(t))) throw new Error('Invalid access profile entry');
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
  const approved = new Map(Object.entries(serverPin?.tools ?? {}).filter(([, p]) => p?.approved === true && hashOk(p.hash)));
  let wall = Date.now();
  const start = wall, mono = performance.now();
  function check(message) {
    const calls = (Array.isArray(message) ? message : [message]).filter(m => m?.method === 'tools/call');
    if (!calls.length) return null;
    // A backwards wall-clock adjustment cannot extend a grant during a session.
    wall = Math.max(wall, Date.now(), start + performance.now() - mono);
    for (const call of calls) {
      const tool = typeof call.params?.name === 'string' ? call.params.name : null;
      const pin = approved.get(tool);
      let reason = allowed && !allowed.has(tool) ? 'profile-denied' : !pin ? 'no-signed-approval' : null;
      if (!reason && ttl !== undefined) {
        const stamp = Date.parse(pin.pinnedAt);
        if (!Number.isFinite(stamp) || new Date(stamp).toISOString() !== pin.pinnedAt || stamp > wall)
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
  return { pins, restricted, check, authenticate, profile: accessProfile ?? null };
}
