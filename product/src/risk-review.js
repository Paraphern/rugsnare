import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalJson } from './hash.js';
import { policyVersionFor } from './pins.js';
import { keyFingerprint, loadPrivateKey, pinsPubPath, readVerifiedPins } from './receipts.js';

// A signed operator judgment independent of server hints. This format has no
// permission bit. In particular it cannot mint an argument or return review.
const format = 'rugsnare.operator-risk/1';
const levels = new Set(['read-only', 'write', 'destructive', 'unknown']);
const identifier = x => typeof x === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(x);
const digest = value => createHash('sha256').update(canonicalJson(value)).digest('hex');
const bytes = statement => Buffer.from(format + '\n' + canonicalJson(statement));
const invalid = 'Risk review requires a current signed baseline, a trusted configured source, an approved tool and an explicit scope.';
const own = (o,k) => o != null && Object.hasOwn(o,k);
function binding({ cwd = process.cwd(), server, tool, scope }) {
  if (![server,tool,scope].every(identifier)) throw new Error(invalid);
  const { pins, verdict } = readVerifiedPins(cwd);
  const service = own(pins.servers, server) && pins.servers[server];
  const pin = own(service?.tools, tool) && service.tools[tool];
  const endpoint = service?.cmd;
  const known = typeof endpoint?.url === 'string' && endpoint.url.trim() ||
    typeof endpoint?.command === 'string' && endpoint.command.trim() &&
    Array.isArray(endpoint.args) && endpoint.args.every(x => typeof x === 'string');
  if (verdict.status !== 'ok' || pins.policyVersion !== policyVersionFor() ||
      !known || pin?.approved !== true || typeof pin.hash !== 'string' ||
      !pin.inputSchema || !pin.proseHash || !pin.schemaHash || !own(pin, 'outputHash') ||
      !own(pin, 'annotations')) throw new Error(invalid);
  const pem = readFileSync(verdict.keySource === 'committed' ? pinsPubPath(cwd)
    : join(cwd,'.rugsnare','keys','ed25519.pub.pem'));
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519' || keyFingerprint(pem) !== verdict.fingerprint) throw new Error(invalid);
  return { key, signer: verdict.fingerprint, subject: digest({ server, tool, scope,
    endpoint, pin, policy: pins.policyVersion }) };
}

export function signRiskReview(options) {
  if (!levels.has(options.level)) throw new Error('Choose read-only, write, destructive or unknown after independent review.');
  const { key, signer, subject } = binding(options);
  const secret = loadPrivateKey(options.cwd);
  if (!secret || !createPublicKey(secret).equals(key)) throw new Error('Use the trusted signing machine with the matching operator key.');
  const statement = { format, signer, subject, level: options.level };
  return { ...statement, signature: sign(null, bytes(statement), secret).toString('hex') };
}

export function verifyRiskReview(options, review) {
  const unknown = { status: 'unverified', level: 'unknown',
    message: 'No matching signed risk record. Verify the source, scope, policy, key and reviewed definition.' };
  try {
    const { key, signer, subject } = binding(options);
    if (!review || Object.keys(review).length !== 5 || review.format !== format ||
        review.signer !== signer || review.subject !== subject || !levels.has(review.level) ||
        typeof review.signature !== 'string' || !/^[0-9a-f]{128}$/.test(review.signature)) return unknown;
    const { signature, ...statement } = review;
    if (!verify(null, bytes(statement), key, Buffer.from(signature,'hex'))) return unknown;
    return { status: 'verified', level: review.level, message: 'Operator classification matches this baseline and scope. No execution permission is conferred.' };
  } catch { return unknown; }
}
