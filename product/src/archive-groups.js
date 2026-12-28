// Only the explicit offline archive reader uses this module. Keys stay in
// memory. In particular no representative is chosen for conflicting entries.
import { isDeepStrictEqual as same } from 'node:util';

// Canonical equality on decoded JSON. Keep signed zero distinct, as in the
// existing ordinary comparison. Never serialize a value into the report.
function identity(v) {
  if (Array.isArray(v)) return '[' + v.map(identity).join(',') + ']';
  if (v !== null && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + identity(v[k])).join(',') + '}';
  }
  return Object.is(v, -0) ? '-0' : JSON.stringify(v);
}
function tally(entries, keys, positions) {
  const full = new Map(), core = new Set(), byField = keys.map(() => new Set());
  const locations = positions ? new Map() : null;
  for (const [i,t] of entries.entries()) {
    const key = identity(t);
    full.set(key, (full.get(key) ?? 0) + 1);
    if (locations) {
      if (!locations.has(key)) locations.set(key, []);
      locations.get(key).push(positions[i]);
    }
    // The marker is outside the domain of JSON values. Keep joint tuples
    // as well as the individual fields so a reassignment is observable.
    const tuple = keys.map((k,i) => {
      const field = Object.hasOwn(t,k) ? identity(t[k]) : '<absent>';
      byField[i].add(field);
      return field;
    });
    core.add(JSON.stringify(tuple));
  }
  return {full, core, byField, locations};
}
function excess(a,b) {
  let n=0;
  for (const [k,v] of a) n += Math.max(0, v - (b.get(k) ?? 0));
  return n;
}
// The positions are evidence only. They are never used as matching keys.
function positionsOf(tools, repeated, key) {
  const out = new Map();
  for (const [i,t] of tools.entries()) {
    const name = t[key];
    if (!repeated.has(name)) continue;
    if (!out.has(name)) out.set(name, []);
    out.get(name).push(i);
  }
  return out;
}

// Cancel identical whole records, including occurrence counts. If both sides
// still have unmatched entries, there is no evidence for a particular edit.
// Variant numbers are local to one name in one comparison.
function compareDefinitions(id, a, b, beforeOnly, afterOnly) {
  const variants = [];
  let matched = 0;
  const keys = new Set([...a.full.keys(), ...b.full.keys()]);
  for (const key of [...keys].sort()) {
    const before = a.full.get(key) ?? 0, after = b.full.get(key) ?? 0;
    matched += Math.min(before, after);
    const row = {variant:variants.length + 1, before, after};
    if (a.locations && b.locations) {
      row.beforeIndexes = a.locations.get(key) ?? [];
      row.afterIndexes = b.locations.get(key) ?? [];
    }
    variants.push(row);
  }
  return {...id, status:beforeOnly && afterOnly ? 'partial' : 'complete',
    matched, beforeOnly, afterOnly, variants};
}

export function archiveGroups(before, after, copies, hashed, fields, inputs) {
  const keys = hashed ? ['descriptionHash','inputHash','outputHash'] : fields;
  const repeated = new Set([...copies[0].keys(), ...copies[1].keys()]);
  const rows = [], groups = [];
  const nameKey = hashed ? 'nameHash' : 'name';
  const indexes = inputs && repeated.size ? inputs.map(s=>positionsOf(s,repeated,nameKey)) : null;
  for (const name of [...repeated].sort()) {
    const left = copies[0].get(name) ?? (before.has(name) ? [before.get(name)] : []);
    const right = copies[1].get(name) ?? (after.has(name) ? [after.get(name)] : []);
    const positions = side => indexes ? indexes[side].get(name) ?? [] : null;
    const a=tally(left,keys,positions(0)), b=tally(right,keys,positions(1));
    const conflict = a.full.size > 1 || b.full.size > 1;
    const addedOccurrences = excess(b.full,a.full), removedOccurrences = excess(a.full,b.full);
    rows.push({
      [hashed?'nameHash':'name']:name,
      beforeCount:left.length, afterCount:right.length,
      beforeVariants:a.full.size, afterVariants:b.full.size, conflict,
      variantsChanged:!same(new Set(a.full.keys()),new Set(b.full.keys())),
      occurrencesChanged:!!(addedOccurrences || removedOccurrences),
      addedOccurrences, removedOccurrences, coreChanged:!same(a.core,b.core),
      fields:left.length && right.length ? fields.filter((_,i)=>!same(a.byField[i],b.byField[i])) : [],
    });
    // These are comparison-local maps, never the input catalogs.
    if (conflict) {
      groups.push(compareDefinitions({[nameKey]:name},a,b,removedOccurrences,addedOccurrences));
      before.delete(name);
      after.delete(name);
    }
  }
  const unresolvedGroups = groups.filter(g=>g.status==='partial').length;
  return {duplicates:rows, definitionComparison:{
    status:unresolvedGroups ? 'partial' : 'complete', unresolvedGroups, groups
  }};
}
