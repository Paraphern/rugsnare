import { isDeepStrictEqual } from 'node:util';
import { sourceRoute } from './pins.js';
import { readJsonFile } from './jsonfile.js';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const types = new Map(Object.entries({
  object: record, array: Array.isArray, integer: Number.isInteger, number: Number.isFinite,
  string: value => typeof value === 'string', boolean: value => typeof value === 'boolean',
  null: value => value === null,
}));
const dialects = new Set([
  'https://json-schema.org/draft/2020-12/schema',
  'http://json-schema.org/draft-07/schema#',
]);
const keywords = new Set(['$schema', 'type', 'properties', 'required', 'additionalProperties', 'items',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems',
  'if', 'then', 'else', 'enum', 'const', 'title', 'description', 'default', 'examples']);

// Evaluate a deliberately small, dialect-independent subset. An unsupported
// or malformed constraint can never be evidence of compatibility.
const bounds = {
  minimum: (a, b) => a >= b, maximum: (a, b) => a <= b,
  exclusiveMinimum: (a, b) => a > b, exclusiveMaximum: (a, b) => a < b,
  minLength: (a, b) => a >= b, maxLength: (a, b) => a <= b,
  minItems: (a, b) => a >= b, maxItems: (a, b) => a <= b,
};

function accepts(schema, value) {
  if (typeof schema === 'boolean') return schema;
  if (!record(schema) || Object.keys(schema).some(key => !keywords.has(key))) return null;
  if (Object.hasOwn(schema, '$schema') && !dialects.has(schema.$schema)) return null;
  if ('type' in schema) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.length || allowed.some(type => !types.has(type))) return null;
    if (!allowed.some(type => types.get(type)(value))) return false;
  }
  if ('enum' in schema) {
    if (!Array.isArray(schema.enum) || !schema.enum.length) return null;
    if (!schema.enum.some(item => isDeepStrictEqual(item, value))) return false;
  }
  if ('const' in schema && !isDeepStrictEqual(schema.const, value)) return false;
  const checks = [];
  if ('if' in schema && ('then' in schema || 'else' in schema)) {
    const condition = accepts(schema.if, value);
    if (condition === null) checks.push(null);
    else {
      const branch = condition ? 'then' : 'else';
      if (branch in schema) checks.push(accepts(schema[branch], value));
    }
  }
  for (const [key, valid] of Object.entries(bounds)) {
    if (!Object.hasOwn(schema, key)) continue;
    const limit = schema[key];
    if (!Number.isFinite(limit)) return null;
    const length = key.endsWith('Length');
    const items = key.endsWith('Items');
    if ((length || items) && (!Number.isSafeInteger(limit) || limit < 0)) return null;
    if (length && typeof value === 'string') checks.push(valid([...value].length, limit));
    if (items && Array.isArray(value)) checks.push(valid(value.length, limit));
    if (!length && !items && typeof value === 'number') checks.push(valid(value, limit));
  }
  if (record(value)) {
    if ('required' in schema) {
      if (!Array.isArray(schema.required) || schema.required.some(key => typeof key !== 'string')) return null;
      if (schema.required.some(key => !Object.hasOwn(value, key))) return false;
    }
    const props = schema.properties === undefined ? {} : schema.properties;
    if (!record(props)) return null;
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(props, key)) checks.push(accepts(props[key], item));
      else if ('additionalProperties' in schema) checks.push(accepts(schema.additionalProperties, item));
    }
  }
  if (Array.isArray(value) && 'items' in schema) {
    for (const item of value) checks.push(accepts(schema.items, item));
  }
  return checks.includes(false) ? false : checks.includes(null) ? null : true;
}

function byName(snapshot) {
  if (!Array.isArray(snapshot?.tools) || snapshot.nextCursor != null) {
    throw new Error('Expected a complete tools/list snapshot (collect every page first)');
  }
  const tools = new Map();
  for (const tool of snapshot.tools) {
    if (typeof tool?.name !== 'string' || !tool.name || tools.has(tool.name)) throw new Error('Missing or duplicate tool name');
    tools.set(tool.name, tool);
  }
  return tools;
}

// Build reviewable offline witnesses. Only examples accepted by the reviewed
// schema are emitted. A tool without such a witness is explicitly uncovered.
function fieldValues(schema) {
  if (!record(schema)) return [null];
  if (Object.hasOwn(schema, 'const')) return [schema.const];
  if (Array.isArray(schema.enum)) return schema.enum.slice(0, 32);
  const values = [null, false, true, 0, 1, '', 'x', [], {}];
  for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum']) {
    const n = schema[key];
    if (Number.isFinite(n)) values.push(n - 1, n, n + 1);
  }
  for (const key of ['minLength', 'maxLength']) {
    const n = schema[key];
    if (Number.isSafeInteger(n) && n >= 0 && n <= 256) {
      for (const size of [Math.max(0, n - 1), n, n + 1]) values.push('x'.repeat(size));
    }
  }
  return values;
}

export function generateExamples(snapshot, output = false) {
  const examples = [], uncovered = [];
  for (const [tool, descriptor] of byName(snapshot)) {
    const schema = output ? descriptor.outputSchema : descriptor.inputSchema;
    const props = Object.entries(schema?.properties ?? {});
    const base = Object.create(null);
    for (const [key, prop] of props) {
      if (Array.isArray(schema.required) && schema.required.includes(key)) {
        const sample = fieldValues(prop).find(value => accepts(prop, value) === true);
        if (sample !== undefined) base[key] = sample;
      }
    }
    const seen = new Set();
    function add(args) {
      const serial = JSON.stringify(args);
      if (seen.has(serial) || accepts(schema, args) !== true) return;
      seen.add(serial);
      examples.push({ id: tool + (output ? '/out/' : '/in/') + seen.size, tool, [output ? 'response' : 'arguments']: args });
    }
    add(base);
    for (const [key, prop] of props) {
      if (seen.size >= 128) break;
      for (const value of fieldValues(prop)) {
        if (seen.size >= 128) break;
        add({ ...base, [key]: value });
      }
    }
    if (!seen.size) uncovered.push(tool);
  }
  return { examples, uncovered };
}

export function compareExamples(reviewed, candidate, examples) {
  const before = byName(reviewed);
  const after = byName(candidate);
  const ids = new Set();
  if (!Array.isArray(examples) || !examples.length) throw new Error('Expected a non-empty array of examples');
  return examples.map(example => {
    const input = record(example) && Object.hasOwn(example, 'arguments');
    const output = record(example) && Object.hasOwn(example, 'response');
    if (!record(example) || typeof example.id !== 'string' || !example.id || ids.has(example.id)
      || typeof example.tool !== 'string' || !example.tool || input === output || (input && !record(example.arguments))) {
      throw new Error('Each example needs a unique string id, tool name and either arguments or response');
    }
    ids.add(example.id);
    const { id, tool } = example;
    const evaluate = tools => {
      if (!tools.has(tool)) return 'absent';
      const descriptor = tools.get(tool);
      const accepted = input ? accepts(descriptor.inputSchema, example.arguments)
        : accepts(descriptor.outputSchema, example.response);
      return accepted === null ? 'unknown' : accepted ? 'accepted' : 'rejected';
    };
    const previous = evaluate(before);
    const current = evaluate(after);
    let status = 'unknown';
    if (previous === 'accepted' && current === 'accepted') status = 'compatible';
    if (input && previous === 'accepted' && ['absent', 'rejected'].includes(current)) status = 'breaking';
    if (output && previous === 'rejected' && current === 'accepted') status = 'breaking';
    return { id, tool, kind: input ? 'input' : 'output', previous, current, status };
  });
}

const words = name => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function migrations(reviewed, candidate, pairs = [], examples = []) {
  const before = byName(reviewed), after = byName(candidate);
  const added = [...after.keys()].filter(name => !before.has(name));
  if (!Array.isArray(pairs)) throw new Error('Expected an array of {from,to} pairs for these snapshots');
  if (!Array.isArray(examples)) throw new Error('Expected client examples array');
  if (examples.length) compareExamples(reviewed, candidate, examples); // validate IDs and input shape before any remapping
  const declared = new Map();
  for (const pair of pairs) {
    if (!before.has(pair?.from) || after.has(pair.from) || !added.includes(pair.to)) throw new Error('Migration pairs must link a removed name to a new name');
    if (!declared.has(pair.from)) declared.set(pair.from, new Set());
    declared.get(pair.from).add(pair.to);
  }
  const removed = [];
  for (const [from, old] of before) {
    if (after.has(from)) continue;
    const candidates = [];
    const oldRoute = sourceRoute(old);
    for (const to of added) {
      const current = after.get(to);
      const route = sourceRoute(current);
      const explicit = declared.get(from)?.has(to);
      if (oldRoute?.server !== route?.server) {
        if (explicit) throw new Error('Declared pair crosses source servers');
        continue;
      }
      const reasons = [];
      if (explicit) reasons.push('user-declared');
      if (route && route.upstreamIdentity === oldRoute.upstreamIdentity) reasons.push('same source identity');
      const oldName = words(from).join('');
      if (oldName && oldName === words(to).join('')) reasons.push('same name after case and separator normalization');
      const a = Object.keys(old.inputSchema?.properties ?? {}).sort();
      const b = Object.keys(current.inputSchema?.properties ?? {}).sort();
      if (a.length >= 2 && isDeepStrictEqual(a, b)) reasons.push('same named input fields');
      const description = old.description?.trim().toLowerCase().replace(/[.!]+$/, '');
      if (description && description === current.description?.trim().toLowerCase().replace(/[.!]+$/, '')) reasons.push('same description');
      else if (oldName && words(from).some(token => token.length >= 3 && words(to).includes(token))) {
        const previous = words(old.description ?? '');
        const next = ' ' + words(current.description ?? '').join(' ') + ' ';
        if (previous.some((_, i) => i + 6 <= previous.length && next.includes(' ' + previous.slice(i, i + 6).join(' ') + ' '))) {
          reasons.push('shared name token and description phrase');
        }
      }
      if (!reasons.length) continue;
      const selected = examples.filter(example => example.tool === from);
      const evidence = selected.length ? compareExamples({ tools: [old] }, { tools: [{ ...current, name: from }] }, selected) : [];
      candidates.push({ to, reasons, ...(evidence.length > 0 && { examples: evidence }) });
    }
    removed.push({ from, candidates });
  }
  return { removed, added };
}

export function runImpact(paths) {
  if (paths.length >= 3 && paths.length <= 5 && paths[0] === 'migrations') {
    console.log(JSON.stringify(migrations(...paths.slice(1).map(readJsonFile)), null, 2));
    return;
  }
  if (paths.length === 2 && ['generate', 'generate-responses'].includes(paths[0])) {
    const { examples, uncovered } = generateExamples(readJsonFile(paths[1]), paths[0] === 'generate-responses');
    console.log(JSON.stringify(examples, null, 2));
    if (uncovered.length) console.error('No generated witness for: ' + JSON.stringify(uncovered));
    process.exitCode = uncovered.length || !examples.length ? 2 : 0;
    return;
  }
  if (paths.length !== 3) throw new Error('Usage: rugsnare impact <reviewed.tools.json> <candidate.tools.json> <examples.json>');
  const inputs = paths.map(file => {
    try { return readJsonFile(file); }
    catch { throw new Error(`Cannot read valid JSON from ${file}`); }
  });
  const results = compareExamples(...inputs);
  console.log(JSON.stringify({ examples: results }, null, 2));
  process.exitCode = results.some(r => r.status === 'breaking') ? 1 : results.some(r => r.status === 'unknown') ? 2 : 0;
}
