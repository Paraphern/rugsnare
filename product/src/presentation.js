import { annotationsEqual } from './pins.js';
import { outputHash, proseHash, schemaHash, toolHash } from './hash.js';

export function validateCosmeticMode(value = 'strict') {
  if (value === 'strict' || value === 'reviewed-text') return value;
  throw new Error('Invalid cosmetic mode. Use --cosmetic-mode strict to review every description edit or reviewed-text to keep the approved wording for minor spacing and final period edits.');
}

// For diagnostics, use static text only. Description strings are untrusted.
export function presentationNotice(code, mode = 'strict') {
  const reason = code === 'RS_DESCRIPTION_SPACING' ? 'Only repeated spaces between words changed.'
    : code === 'RS_DESCRIPTION_PERIOD' ? 'Only the final period changed.' : null;
  if (!reason) return 'The tool description changed. Run rugsnare diff and check the wording and contract before approving.';
  return mode === 'reviewed-text'
    ? reason + ' RugSnare kept the approved description. Other checks still apply.'
    : reason + ' Strict text comparison still flags this edit. Run rugsnare diff to review it.';
}

// A deliberately small grammar for plain sentences. A difference in words,
// spacing at a boundary, punctuation inside the text or a mixed edit stays
// subject to normal drift checks. Never collapse arbitrary Unicode whitespace.
const prose = /^\p{Lu}\p{Ll}+(?: +\p{Ll}+)+\.?$/u;
function formatChange(before, after) {
  if (before.length > 512 || after.length > 512 || !prose.test(before) || !prose.test(after)) return null;
  if (before + '.' === after || after + '.' === before) return 'RS_DESCRIPTION_PERIOD';
  return before.replace(/ +/g, ' ') === after.replace(/ +/g, ' ') ? 'RS_DESCRIPTION_SPACING' : null;
}

const descriptorKeys = new Set(['name', 'description', 'inputSchema', 'outputSchema', 'annotations', 'icons']);
const hints = new Set(['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function knownAnnotations(value) {
  return value == null || (record(value) && Object.entries(value).every(([key, v]) =>
    key === 'title' ? typeof v === 'string' : hints.has(key) && typeof v === 'boolean'));
}

function matchesPin(tool, pin) {
  // Fail conservatively on older pins, extension fields, or malformed types.
  // The main tool hash does not cover annotations and the response schema.
  return pin.approved === true && !pin.route && Object.hasOwn(pin, 'annotations')
    && Object.hasOwn(pin, 'outputHash') && Object.keys(tool).every(k => descriptorKeys.has(k))
    && record(tool.inputSchema) && (!Object.hasOwn(tool, 'outputSchema') || record(tool.outputSchema))
    && (!Object.hasOwn(tool, 'icons') || Array.isArray(tool.icons))
    && knownAnnotations(pin.annotations) && knownAnnotations(tool.annotations)
    && annotationsEqual(pin.annotations, tool.annotations)
    && pin.outputHash === outputHash(tool) && pin.schemaHash === schemaHash(tool)
    && pin.proseHash === proseHash(tool) && pin.hash === toolHash(tool);
}

/**
 * Prepare a catalog before normal pin comparison. This never approves a tool,
 * edits a pin, or adds an allow rule. The opt-in mode can only substitute a
 * previously approved description, after verifying the resulting descriptor.
 */
export function prepareCatalog(tools, serverPin, cosmeticMode) {
  const mode = validateCosmeticMode(cosmeticMode);
  const notices = [];
  let prepared = tools;
  if (!Array.isArray(tools) || !record(serverPin?.tools)) return { tools, notices };
  const seen = new Set();
  const duplicates = new Set();
  for (const t of tools) {
    if (seen.has(t?.name)) duplicates.add(t?.name);
    seen.add(t?.name);
  }
  for (const [i, t] of tools.entries()) {
    const name = t?.name;
    if (typeof name !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(name)
      || duplicates.has(name) || !Object.hasOwn(serverPin.tools, name)) continue;
    const pin = serverPin.tools[name];
    if (!record(pin) || typeof pin.description !== 'string' || typeof t.description !== 'string'
      || pin.description === t.description) continue;
    const code = formatChange(pin.description, t.description);
    if (code) {
      const reviewed = { ...t, description: pin.description };
      let eligible = false;
      try { eligible = matchesPin(reviewed, pin); }
      catch { /* An unverifiable descriptor must remain on the normal review path. */ }
      if (eligible) {
        notices.push({ tool: name, code });
        if (mode === 'reviewed-text') {
          if (prepared === tools) prepared = tools.slice();
          prepared[i] = reviewed;
        }
        continue;
      }
    }
    notices.push({ tool: name, code: 'RS_DESCRIPTION_CHANGED' });
  }
  return { tools: prepared, notices };
}

// Both transports show the same explanation. No raw description is copied into
// a terminal or event by this comparison.
export function comparePresentation(result, serverPin, mode, report) {
  if (!Array.isArray(result?.tools)) return;
  const {tools, notices} = prepareCatalog(result.tools, serverPin, mode);
  result.tools = tools;
  for (const {tool,code} of notices) report({tool, code, message:presentationNotice(code, mode)});
}
