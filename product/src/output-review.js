import { supportedSchema, valueVerdict } from './argument-review.js';
import { label } from './diagnostics.js';
import { logEvent } from './events.js';
import { outputHash } from './hash.js';
import { redactResult } from './vault.js';

const warnings = {
  mismatch: 'The returned structuredContent failed the approved output schema.',
  missing: 'The tool declared an output schema but returned no structuredContent.',
  unsupported: 'The checker could not evaluate this schema or value within its supported limits.',
  unavailable: 'The reviewed output definition could not be verified.',
  'invalid-result': 'The tool returned an invalid result envelope.',
};

// Capture the approved output separately. The tool hash alone omits it.
// Never obtain a replacement schema from a tools/list or tools/call reply.
function snapshot(pin) {
  try {
    if (pin?.approved !== true || typeof pin.hash !== 'string' || !/^[a-f0-9]{64}$/.test(pin.hash)) return;
    if (pin.outputHash === null && !Object.hasOwn(pin, 'outputSchema')) {
      return { hash: pin.hash, status: 'no-schema' };
    }
    if (!pin.outputSchema || !pin.outputHash || pin.outputHash !== outputHash(pin)) return;
    const binding = { hash: pin.hash, outputHash: pin.outputHash };
    if (!supportedSchema(pin.outputSchema)) return { ...binding, status: 'unsupported' };
    return { ...binding, schema: structuredClone(pin.outputSchema) };
  } catch {
    // Malformed or excessively deep pins cannot establish a match.
    return undefined;
  }
}

function inspect(binding, result, vault) {
  if (!binding) return 'unavailable';
  if (binding.status) return binding.status;
  if (!result || typeof result !== 'object' || Array.isArray(result) ||
      (Object.hasOwn(result, 'isError') && result.isError !== false)) return 'invalid-result';
  if (!Object.hasOwn(result, 'structuredContent')) return 'missing';
  // Correlation happens before transport-specific redaction. Review only
  // the placeholder form visible to the client without altering the reply.
  const scrubbed = redactResult(result, vault);
  const visible = scrubbed.redacted.length ? scrubbed.result : result;
  const verdict = valueVerdict(binding.schema, visible.structuredContent);
  return verdict === 'accepted' ? 'matched' : verdict === 'rejected' ? 'mismatch' : 'unsupported';
}

// onResult runs synchronously on the exact correlated successful response.
// This observer has no dispatch capability and never stores the result.
export function createOutputReview({ cwd, server, serverPin, transport, proxySessionId, writeNotice, vault }) {
  const baselines = new Map();
  for (const [tool, pin] of Object.entries(serverPin?.tools ?? {})) {
    const binding = snapshot(pin);
    if (binding) baselines.set(tool, binding);
  }
  return function review({ tool, callId, approvedPinHash }, result) {
    const pin = baselines.get(tool);
    const binding = pin && pin.hash === approvedPinHash ? pin : undefined;
    let status;
    try { status = inspect(binding, result, vault); } catch { status = 'unsupported'; }
    logEvent({ kind: 'output-review', server, transport, proxySessionId, tool, callId,
      outputHash: binding?.outputHash ?? null, status }, cwd);
    if (Object.hasOwn(warnings, status)) {
      try {
        writeNotice?.(`[rugsnare] OUTPUT-REVIEW (${status}): ${label(server)}/${label(tool)}. ` +
          warnings[status] + ' The call was already submitted. Check upstream state before retrying.');
      } catch { /* A warning cannot change the call outcome. */ }
    }
    return status;
  };
}
