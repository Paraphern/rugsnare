import { formatChange } from './description-review.js';
import { annotationsEqual } from './pins.js';
import { presentationHash, outputHash, proseHash, schemaHash, toolHash } from './hash.js';

export function validateCosmeticMode(value = 'strict') {
  if (value === 'strict' || value === 'reviewed-text') return value;
  throw new Error('Invalid cosmetic mode. Use --cosmetic-mode strict to review every description edit or reviewed-text to keep the approved wording for eligible spacing, final period or generated schema title edits.');
}

// For diagnostics, use static text only. Description strings are untrusted.
export function presentationNotice(code, mode = 'strict') {
  if (code === 'RS_SCHEMA_TITLE') {
    const reason = 'Only the generated input schema title changed. ';
    return reason + (mode === 'reviewed-text'
      ? 'RugSnare kept the approved title. Other checks still apply.'
      : 'Strict comparison still flags this edit. Run rugsnare diff to review it.');
  }
  const reason = code === 'RS_DESCRIPTION_SPACING' ? 'Only repeated spaces between words changed.'
    : code === 'RS_DESCRIPTION_PERIOD' ? 'Only the final period changed.' : null;
  if (!reason) return 'The tool description changed. Run rugsnare diff and check the wording and contract before approving.';
  return mode === 'reviewed-text'
    ? reason + ' RugSnare kept the approved description. Other checks still apply.'
    : reason + ' Strict text comparison still flags this edit. Run rugsnare diff to review it.';
}

const descriptorKeys = new Set(['name', 'description', 'inputSchema', 'outputSchema', 'annotations', 'icons', 'execution']);
const hints = new Set(['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function knownAnnotations(value) {
  return value == null || (record(value) && Object.entries(value).every(([key, v]) =>
    key === 'title' ? typeof v === 'string' :
    key === 'category' ? typeof v === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(v) :
    hints.has(key) && typeof v === 'boolean'));
}

// Recognize two generator spellings derived from the exact tool name.
// Free-form text, missing titles and nested labels never qualify.
function generatedTitleChange(name, before, after) {
  if (typeof before !== 'string' || typeof after !== 'string' || before === after
      || !/^[a-z][a-z0-9]*(?:_[a-z][a-z0-9]*)+$/.test(name)) return false;
  const parts = name.split('_');
  const qualified = parts.map(w => w[0].toUpperCase() + w.slice(1)).join('');
  const local = parts.slice(1).join('_') + 'Arguments';
  return (before === qualified && after === local) || (before === local && after === qualified);
}

function matchesPin(tool, pin, titleEdit) {
  if (Object.hasOwn(tool, 'execution') && !(record(tool.execution)
      && Object.keys(tool.execution).length === 1 && tool.execution.taskSupport === 'forbidden')) return false;
  if (titleEdit || Object.hasOwn(tool, 'execution') || tool.annotations?.category !== undefined
      || pin.annotations?.category !== undefined || Object.hasOwn(pin, 'presentationHash')) {
    if (!Object.hasOwn(pin, 'presentationHash') || pin.presentationHash !== presentationHash(tool)) return false;
  }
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
 * previously approved description or title after verifying the resulting descriptor.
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
    if (!record(pin) || typeof pin.description !== 'string' || typeof t.description !== 'string') continue;
    const titleEdit = pin.description === t.description;
    if (titleEdit && (!record(t.inputSchema) || !record(pin.inputSchema)
        || !generatedTitleChange(name, pin.inputSchema.title, t.inputSchema.title))) continue;
    const code = titleEdit ? 'RS_SCHEMA_TITLE' : formatChange(pin.description, t.description);
    if (code) {
      const reviewed = titleEdit
        ? { ...t, inputSchema: { ...t.inputSchema, title: pin.inputSchema.title } }
        : { ...t, description: pin.description };
      let eligible = false;
      try { eligible = matchesPin(reviewed, pin, titleEdit); }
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
    if (!titleEdit) notices.push({ tool: name, code: 'RS_DESCRIPTION_CHANGED' });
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
