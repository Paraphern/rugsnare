import { createHash } from 'node:crypto';

// Missing pin (legacy), no instructions (null), and the empty string differ.
export function instructionsDigest(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result))
    throw new Error('Missing initialize result.');
  if (!Object.hasOwn(result, 'instructions')) return null;
  const text = result.instructions;
  if (typeof text !== 'string' || /[\ud800-\udfff]/u.test(text))
    throw new Error('Invalid server instructions.');
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
export function instructionState(pin, result) {
  const digest = instructionsDigest(result);
  return !Object.hasOwn(pin, 'instructionsHash') ? 'unmeasured'
    : pin.instructionsHash === digest ? 'same' : 'changed';
}
