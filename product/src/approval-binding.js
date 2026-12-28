import { createHash } from 'node:crypto';
import { canonicalJson } from './hash.js';

// A versioned comparison for a single reviewed definition. Keep surfaceHash,
// existing signed pins, and the proxy's authorization decisions independent.
export const approvalFormat = 'rugsnare.approval/1';

const fields = ['upstream', 'originalName', 'scope', 'target', 'policyRevision'];
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = v => typeof v === 'string' && !/[\ud800-\udfff]/u.test(v);
const id = v => text(v) && /[^ ]/.test(v) && !/[\u0000-\u001f\u007f]/.test(v);
function invalid() { throw new TypeError('Unsupported reviewed tool binding'); }

// Keep this interoperable subset deliberately small. The canonicalizer also
// accepts non-JSON JavaScript values, which could silently erase differences.
function validate(value, depth = 0) {
  if (depth > 64) invalid();
  if (value === null || typeof value === 'boolean' || Number.isSafeInteger(value) || text(value)) return;
  if (typeof value !== 'object') invalid();
  const array = Array.isArray(value);
  const proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) invalid();
  const keys = Reflect.ownKeys(value);
  if (array && keys.length !== value.length + 1) invalid();
  for (const [index, key] of keys.entries()) {
    if (array && key === 'length') continue;
    if (!text(key) || (array && key !== String(index))) invalid();
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d.enumerable || !Object.hasOwn(d, 'value')) invalid();
    validate(d.value, depth + 1);
  }
}

// Input is a decoded JSON record with trusted context supplied by the caller.
// A matching digest does not authorize dispatch or authenticate the source.
export function approvalDigest(binding) {
  validate(binding);
  if (!record(binding) || Object.keys(binding).length !== fields.length + 1 ||
      !fields.every(k => Object.hasOwn(binding, k) && id(binding[k])) ||
      !Object.hasOwn(binding, 'tool')) invalid();
  const { tool } = binding;
  if (!record(tool) || !Object.hasOwn(tool, 'name') || !id(tool.name) ||
      !Object.hasOwn(tool, 'inputSchema') || !record(tool.inputSchema) ||
      (Object.hasOwn(tool, 'outputSchema') && !record(tool.outputSchema)) ||
      (Object.hasOwn(tool, 'description') && !text(tool.description))) invalid();
  const bytes = canonicalJson({ format: approvalFormat, ...binding });
  return createHash('sha256').update(bytes, 'utf8').digest('hex');
}
