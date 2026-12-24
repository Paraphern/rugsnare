// Offline observations only. Nothing here owns a pin, a grant or a dispatch route.
// Caller-provided source labels refer to operator configuration, never a server's display name.
const messages = {
  RS_SIMILAR_NAMES: 'Similar names occur on different sources. Check the original source and tool before choosing.',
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
const labels = new Set(['description', 'title', 'properties', 'items', 'additionalProperties',
  'required', 'allOf', 'anyOf', 'oneOf', 'if', 'then', 'else', 'enum', 'const', 'examples',
  'default', '$defs', 'definitions', 'prefixItems', 'patternProperties', 'dependentSchemas']);
const dynamicKeys = new Set(['properties', '$defs', 'definitions', 'patternProperties', 'dependentSchemas']);
export function reviewToolSignals(tool) {
  if (!record(tool)) return [];
  const signals = [];
  const action = typeof tool.name === 'string' ? tool.name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_./-]/g, ' ') : '';
  if (tool.annotations?.readOnlyHint === true && (mutation.test(action) ||
      (typeof tool.description === 'string' && mutation.test(tool.description.trimStart())))) {
    signals.push(signal('RS_READ_ONLY_CONFLICT'));
  }
  // @N is an ordinal in the original object. Never copy a private field name or value.
  let remaining = 4096;
  function inspect(value, path, depth, hideKeys = false) {
    if (--remaining < 0 || depth > 48 || signals.length >= 128) { remaining = -1; return; }
    if (typeof value === 'string') {
      if (directionOverride.test(value)) signals.push(signal('RS_DIRECTION_OVERRIDE', { path }));
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const array = Array.isArray(value);
    let index = 0;
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      if (remaining < 0) break;
      const segment = array && number.test(key) ? key : !hideKeys && labels.has(key) ? key : '@' + index;
      const childPath = path + '/' + segment;
      if (directionOverride.test(key)) signals.push(signal('RS_DIRECTION_OVERRIDE', { path: childPath + '/@key' }));
      inspect(value[key], childPath, depth + 1, !hideKeys && dynamicKeys.has(key));
      index++;
    }
  }
  for (const field of ['name', 'title', 'description', 'inputSchema', 'outputSchema', 'annotations']) {
    if (Object.hasOwn(tool, field)) inspect(tool[field], '/' + field, 0);
  }
  if (remaining < 0) signals.push(signal('RS_REVIEW_INCOMPLETE'));
  return signals;
}

// Small, explicit set of visual aliases. Keep display comparison local to this report.
const aliases = { а:'a', е:'e', о:'o', р:'p', с:'c', х:'x', у:'y', і:'i', ѕ:'s', ο:'o', ρ:'p' };
function displayKey(name) {
  return name.normalize('NFKC').toLowerCase().replace(/[аеорсхуіѕορ]/gu, c => aliases[c]).replace(/[-_.]/g, '_');
}
export function reviewCatalogSignals(catalogs) {
  const signals = [], versions = [], names = new Map();
  if (!Array.isArray(catalogs)) return { signals, versions };
  for (const [sourceIndex, catalog] of catalogs.entries()) {
    if (!record(catalog)) continue;
    if (Object.hasOwn(catalog, 'previous') || Object.hasOwn(catalog, 'current')) {
      const status = compareDeclaredVersions(catalog.previous, catalog.current, catalog);
      versions.push({ sourceIndex, status });
      if (status === 'decrease') signals.push(signal('RS_VERSION_DECREASE', { sourceIndex }));
    }
    if (!Array.isArray(catalog.tools)) continue;
    for (const [toolIndex, tool] of catalog.tools.entries()) {
      const location = { sourceIndex, toolIndex };
      for (const item of reviewToolSignals(tool)) signals.push({ ...location, ...item });
      if (!nonempty(catalog.source) || !nonempty(tool?.name) || tool.name.length > 256) continue;
      const key = displayKey(tool.name);
      if (!names.has(key)) names.set(key, new Map());
      const group = names.get(key);
      if (group.has(catalog.source)) continue;
      // One representative per source avoids a quadratic number of alerts.
      if (group.size) {
        const first = group.values().next().value;
        signals.push(signal('RS_SIMILAR_NAMES', { ...location,
          otherSourceIndex: first.sourceIndex, otherToolIndex: first.toolIndex }));
      }
      group.set(catalog.source, location);
    }
  }
  return { signals, versions };
}
