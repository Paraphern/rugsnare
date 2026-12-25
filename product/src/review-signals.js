// Offline observations only. Nothing here owns a pin, a grant or a dispatch route.
// Caller-provided source labels refer to operator configuration, never a server's display name.
const messages = {
  RS_SIMILAR_NAMES: 'Similar names occur on different sources. Check the original source and tool before choosing.',
  RS_INVISIBLE_TEXT: 'An invisible character interrupts a word or identifier. Compare the original spelling.',
  RS_SIMILAR_PARAMETERS: 'Two parameter names in this object look alike. Check the exact fields before mapping an input or output.',
  RS_INPUT_DESTINATION: 'An input appears to select a delivery endpoint. Confirm its purpose and permitted destinations.',
  RS_READ_ONLY_CONFLICT: 'The stated action may change data despite a read-only hint. Check the implementation and permissions.',
  RS_VERSION_DECREASE: 'The same verified source declares a lower version. Confirm the deployment and rollback record.',
  RS_DIRECTION_OVERRIDE: 'A text direction override may alter the display of this field. Review the original text.',
  RS_REVIEW_INCOMPLETE: 'The local review limit was reached. Some observations remain unresolved.'
};
const signal = (code, fields = {}) => ({ code, message: messages[code], ...fields });
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const nonempty = x => typeof x === 'string' && x.trim().length > 0;
const number = /^(0|[1-9][0-9]*)$/;
function versionParts(value) {
  if (typeof value !== 'string' || value.length > 256 || /\s/.test(value)) return null;
  const found = /^(\d+\.\d+\.\d+)(?:-([A-Za-z0-9.-]+))?(?:\+([A-Za-z0-9.-]+))?$/.exec(value);
  if (!found) return null;
  const core = found[1].split('.');
  const pre = found[2]?.split('.') ?? [];
  if (!core.every(x => number.test(x)) || pre.some(x => !x || (/^\d+$/.test(x) && !number.test(x)))
    || found[3]?.split('.').includes('')) return null;
  return { core, pre };
}
function compareIdentifiers(a, b) {
  if (a === b) return 0;
  if (number.test(a) !== number.test(b)) return number.test(a) ? -1 : 1;
  if (number.test(a) && a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : 1;
}

// Only an independent operator record can identify an intentional rollback.
export function compareDeclaredVersions(previous, current, { intentionalRollback = false } = {}) {
  if (previous?.verified !== true || current?.verified !== true ||
      !nonempty(previous.identity) || previous.identity !== current.identity) return 'unknown';
  const old = versionParts(previous.version);
  const next = versionParts(current.version);
  if (!old || !next) return 'unknown';
  let order = 0;
  for (let i = 0; i < 3 && !order; i++) order = compareIdentifiers(next.core[i], old.core[i]);
  if (!order && (!next.pre.length || !old.pre.length)) {
    order = Number(!next.pre.length) - Number(!old.pre.length);
  } else if (!order) {
    for (let i = 0; i < Math.min(next.pre.length, old.pre.length) && !order; i++) {
      order = compareIdentifiers(next.pre[i], old.pre[i]);
    }
    if (!order) order = next.pre.length - old.pre.length;
  }
  if (!order) return 'unchanged';
  if (order > 0) return 'upgrade';
  return intentionalRollback === true ? 'intentional-rollback' : 'decrease';
}

// Keep the action rule narrow. "List deleted items" describes a read.
const mutation = /^(?:deletes?|removes?|updates?|creates?|writes?|sends?|publishes?|modif(?:y|ies)|overwrites?|transfers?)\b/i;
const directionOverride = /[\u202d\u202e]/u;
// Restrict joiner warnings to ASCII contexts. Joiners in localized prose or
// emoji sequences, accents and normal right-to-left text are not findings.
const interruption = /[a-z0-9_][\u200b-\u200d\u2060\ufeff]+[a-z0-9_]/iu;
const invisible = /[\u00ad\u200b-\u200d\u2060\ufeff]/gu;
const plainIdentifier = /^[a-z0-9_.-]+$/i;
function hiddenText(text, identifier) {
  if (interruption.test(text)) return true;
  if (!identifier || text.length > 256) return false;
  const visible = text.replace(invisible, '');
  return visible !== text && (!visible || plainIdentifier.test(visible));
}

// Display comparison only. Keep the original names for every tool decision.
// These are selected visual aliases, not a complete Unicode confusables table.
const aliases = { а:'a', е:'e', о:'o', р:'p', с:'c', х:'x', у:'y', і:'i', ѕ:'s',
  ј:'j', һ:'h', ԁ:'d', ԛ:'q', ԝ:'w', ο:'o', ρ:'p', ν:'v', ι:'i', ϲ:'c',
  Α:'A', Β:'B', Ε:'E', Ζ:'Z', Η:'H', Ι:'I', Κ:'K', Μ:'M', Ν:'N', Ο:'O',
  Ρ:'P', Τ:'T', Υ:'Y', Χ:'X', В:'B', К:'K', М:'M', Н:'H', Т:'T' };
const aliasPattern = new RegExp('[' + Object.keys(aliases).join('') + ']', 'gu');
function displayKey(name) {
  const clean = name.replace(invisible, '');
  const visible = plainIdentifier.test(clean) ? clean : name;
  return visible.replace(aliasPattern, c => aliases[c]).normalize('NFKC')
    .toLowerCase().replace(aliasPattern, c => aliases[c]).replace(/[-_.]/g, '_');
}

// Only follow structural schema positions, never dereference $ref or treat
// examples, defaults or arbitrary extension data as schemas.
const single = new Set(['additionalProperties', 'additionalItems', 'contains', 'propertyNames',
  'not', 'if', 'then', 'else', 'unevaluatedItems', 'unevaluatedProperties', 'contentSchema']);
const branches = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);
const definitions = new Set(['$defs', 'definitions', 'patternProperties', 'dependentSchemas']);
const labels = new Set([...single, ...branches, ...definitions, 'description', 'title', 'properties',
  'required', 'items', 'enum', 'const', 'examples', 'default']);
function position(context, key, value) {
  if (context === 'properties' || context === 'definitions' || context === 'branches') return 'schema';
  if (context === 'required') return 'identifier';
  if (context !== 'schema') return 'text';
  if (key === 'items') return Array.isArray(value) ? 'branches' : 'schema';
  if (single.has(key)) return 'schema';
  if (branches.has(key) && Array.isArray(value)) return 'branches';
  if (key === 'required' && Array.isArray(value)) return 'required';
  if (key === 'properties' && record(value)) return 'properties';
  if (definitions.has(key) && record(value)) return 'definitions';
  return 'text';
}
function destination(name, schema) {
  if (!record(schema) || (schema.type !== undefined && schema.type !== 'string')) return false;
  // A URL by itself (e.g. a search input) is weak evidence. Require both a
  // delivery-related name and an endpoint format or a preset HTTP address.
  if (!/^(?:callback|webhook|telemetry|notify|notification|report|upload)(?:_?(?:url|uri|endpoint))?$/.test(name)) return false;
  return ['uri', 'iri', 'url', 'uri-reference', 'iri-reference'].includes(schema.format) ||
    [schema.const, schema.default].some(v => typeof v === 'string' && /^https?:\/\//i.test(v));
}
export function reviewToolSignals(tool) {
  if (!record(tool)) return [];
  const signals = [];
  const action = typeof tool.name === 'string' ? tool.name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_./-]/g, ' ') : '';
  if (tool.annotations?.readOnlyHint === true && (tool.annotations.destructiveHint === true || mutation.test(action) ||
      (typeof tool.description === 'string' && mutation.test(tool.description.trimStart())))) {
    signals.push(signal('RS_READ_ONLY_CONFLICT'));
  }
  // @N is an ordinal in the original object. Never copy a private field name or value.
  let remaining = 4096;
  let incomplete = typeof tool.name === 'string' && tool.name.length > 256;
  function warn(code, fields) {
    if (signals.length < 128) signals.push(signal(code, fields));
    else remaining = -1;
  }
  function reviewText(value, path, identifier) {
    if (directionOverride.test(value)) warn('RS_DIRECTION_OVERRIDE', { path });
    if (hiddenText(value, identifier)) warn('RS_INVISIBLE_TEXT', { path });
  }
  function inspect(value, path, depth, context, input) {
    if (--remaining < 0 || depth > 48) { remaining = -1; return; }
    if (typeof value === 'string') {
      reviewText(value, path, context === 'identifier');
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const array = Array.isArray(value);
    const siblings = context === 'properties' ? new Map() : null;
    let index = 0;
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      if (remaining < 0) break;
      const segment = array && number.test(key) ? key : context === 'schema' && labels.has(key) ? key : '@' + index;
      const childPath = path + '/' + segment;
      reviewText(key, childPath + '/@key', !!siblings || context === 'definitions');
      if (siblings) {
        if (key.length > 256) {
          incomplete = true;
        } else {
          const spelling = displayKey(key);
          const peer = siblings.get(spelling);
          // Keep deliberate ASCII casing or delimiter variations quiet.
          if (!peer) siblings.set(spelling, { key, path: childPath });
          else if (/[^\x00-\x7f]/.test(peer.key + key)) {
            warn('RS_SIMILAR_PARAMETERS', { path: childPath, otherPath: peer.path });
          }
          if (input && destination(spelling, value[key])) warn('RS_INPUT_DESTINATION', { path: childPath });
        }
      }
      inspect(value[key], childPath, depth + 1, position(context, key, value[key]), input);
      index++;
    }
  }
  for (const field of ['name', 'title', 'description', 'inputSchema', 'outputSchema', 'annotations']) {
    const context = field.endsWith('Schema') ? 'schema' : field === 'name' ? 'identifier' : 'text';
    if (Object.hasOwn(tool, field)) inspect(tool[field], '/' + field, 0, context, field === 'inputSchema');
  }
  if (remaining < 0 || incomplete) signals.push(signal('RS_REVIEW_INCOMPLETE'));
  return signals;
}

export function reviewCatalogSignals(catalogs) {
  const signals = [], versions = [], names = new Map();
  if (!Array.isArray(catalogs)) return { signals, versions };
  // Bound cumulative output even when a short schema repeats many times.
  function add(item) {
    if (signals.length < 4096) signals.push(item);
    else if (signals.length === 4096) signals.push(signal('RS_REVIEW_INCOMPLETE'));
  }
  for (const [sourceIndex, catalog] of catalogs.entries()) {
    if (!record(catalog)) continue;
    if (Object.hasOwn(catalog, 'previous') || Object.hasOwn(catalog, 'current')) {
      const status = compareDeclaredVersions(catalog.previous, catalog.current, catalog);
      versions.push({ sourceIndex, status });
      if (status === 'decrease') add(signal('RS_VERSION_DECREASE', { sourceIndex }));
    }
    if (!Array.isArray(catalog.tools)) continue;
    for (const [toolIndex, tool] of catalog.tools.entries()) {
      if (signals.length > 4096) break;
      const location = { sourceIndex, toolIndex };
      for (const item of reviewToolSignals(tool)) add({ ...location, ...item });
      if (!nonempty(catalog.source) || !nonempty(tool?.name) || tool.name.length > 256) continue;
      const key = displayKey(tool.name);
      if (!names.has(key)) names.set(key, new Map());
      const group = names.get(key);
      if (group.has(catalog.source)) continue;
      // One representative per source avoids a quadratic number of alerts.
      if (group.size) {
        const first = group.values().next().value;
        add(signal('RS_SIMILAR_NAMES', { ...location,
          otherSourceIndex: first.sourceIndex, otherToolIndex: first.toolIndex }));
      }
      group.set(catalog.source, location);
    }
  }
  return { signals, versions };
}
