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
const keywords = new Set(['pattern', 'propertyNames', '$schema', '$defs', '$ref', 'anyOf', 'type', 'properties', 'required', 'additionalProperties', 'items',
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

// Anchored ASCII tokens only. One variable-width range is resolved by length.
// No evaluation of user-supplied regular expressions.
function boundedPattern(pattern, value) {
  if (typeof pattern !== 'string' || pattern.length > 512 ||
      !pattern.startsWith('^') || !pattern.endsWith('$')) return null;
  const tokens = [];
  let fixed = 0, variable = false;
  const atom = /([a-zA-Z0-9_-]|\[([a-zA-Z0-9_-]+)\])(?:\{(0|[1-9][0-9]{0,3})(?:,(0|[1-9][0-9]{0,3}))?\})?/y;
  let index = 1;
  while (index < pattern.length - 1) {
    atom.lastIndex = index;
    const match = atom.exec(pattern);
    if (!match || tokens.length >= 128) return null;
    index = atom.lastIndex;
    const [,literal,group,lower,upper] = match;
    const min = Number(lower ?? 1), max = Number(upper ?? min);
    if (max < min || max > 4096 || (min !== max && variable)) return null;
    if (min === max) fixed += min;
    else variable = true;
    const chars = new Set();
    if (!group) chars.add(literal);
    else for (let i=0; i<group.length; i++) {
      const first = group[i];
      if (group[i+1] === '-' && i+2 < group.length) {
        const last = group[i+2];
        if (first === '-' || last === '-' || first > last) return null;
        for (let code=first.charCodeAt(0); code<=last.charCodeAt(0); code++)
          chars.add(String.fromCharCode(code));
        i += 2;
      } else {
        if (first === '-' && i !== 0 && i !== group.length-1) return null;
        chars.add(first);
      }
    }
    tokens.push({chars,min,max});
  }
  if (typeof value !== 'string') return true;
  if (value.length > 8192) return null;
  let pos = 0;
  for (const {chars,min,max} of tokens) {
    const count = min === max ? min : value.length - fixed;
    if (count < min || count > max) return false;
    for (let i=0; i<count; i++) if (!chars.has(value[pos++])) return false;
  }
  return pos === value.length;
}

function accepts(root, value) {
  // Bound recursive references and branch expansion per witness. No external resolution.
  let budget = 10000;
  const limit = Symbol();
  function visit(schema, item, depth = 0) {
    if (--budget < 0 || depth > 64) throw limit;
    return evaluate(schema, item, (child, data) => visit(child, data, depth + 1), root);
  }
  try { return visit(root, value); }
  catch (error) { if (error === limit) return null; throw error; }
}

function evaluate(schema, value, visit, root) {
  if (typeof schema === 'boolean') return schema;
  if (!record(schema) || Object.keys(schema).some(key => !keywords.has(key))) return null;
  if (Object.hasOwn(schema, '$schema') && !dialects.has(schema.$schema)) return null;
  const checks = [];
  if ('pattern' in schema) checks.push(boundedPattern(schema.pattern,value));
  if ('propertyNames' in schema && typeof schema.propertyNames !== 'boolean' &&
      !record(schema.propertyNames)) return null;
  if (Object.hasOwn(schema, '$defs') && !record(schema.$defs)) return null;
  if (Object.hasOwn(schema, '$ref')) {
    // Draft 7 ignores siblings. Only support the 2020-12 local definition form.
    if (root.$schema === 'http://json-schema.org/draft-07/schema#' || (schema !== root && schema.$schema) ||
        typeof schema.$ref !== 'string' || !/^#\/\$defs\/[A-Za-z0-9._-]+$/.test(schema.$ref)) return null;
    const name = schema.$ref.slice(8);
    if (!record(root.$defs) || !Object.hasOwn(root.$defs, name)) return null;
    checks.push(visit(root.$defs[name], value));
  }
  if ('anyOf' in schema) {
    if (!Array.isArray(schema.anyOf) || !schema.anyOf.length ||
        schema.anyOf.some(x => typeof x !== 'boolean' && !record(x))) return null;
    let result = false;
    for (const option of schema.anyOf) {
      const match = visit(option, value);
      if (match === true) { result = true; break; }
      if (match === null) result = null;
    }
    checks.push(result);
  }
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
  if ('if' in schema && ('then' in schema || 'else' in schema)) {
    const condition = visit(schema.if, value);
    if (condition === null) checks.push(null);
    else {
      const branch = condition ? 'then' : 'else';
      if (branch in schema) checks.push(visit(schema[branch], value));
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
      if ('propertyNames' in schema) checks.push(visit(schema.propertyNames,key));
      if (Object.hasOwn(props, key)) checks.push(visit(props[key], item));
      else if ('additionalProperties' in schema) checks.push(visit(schema.additionalProperties, item));
    }
  }
  if (Array.isArray(value) && 'items' in schema) {
    for (const item of value) checks.push(visit(schema.items, item));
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

// Bound work before constructing nested variants. Each child is sampled once.
function nestedValues(schema, budget, depth = 0) {
  if (depth > 8 || budget.left-- <= 0) return [];
  const values = fieldValues(schema);
  if (!record(schema) || 'enum' in schema || 'const' in schema) return values;
  if (schema.items !== undefined) {
    const items = nestedValues(schema.items, budget, depth + 1).filter(v => accepts(schema.items, v) === true);
    for (const size of new Set([1, schema.minItems, schema.maxItems])) {
      if (!Number.isInteger(size) || size < 1 || size > 16) continue;
      for (const item of items.slice(0, 16)) {
        if ((JSON.stringify(item).length + 1) * size <= 4096) values.push(Array(size).fill(item));
      }
    }
  }
  if (record(schema.properties)) {
    const base = Object.create(null);
    const fields = [];
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (budget.left <= 0) break;
      const samples = nestedValues(prop, budget, depth + 1).filter(v => accepts(prop, v) === true);
      fields.push([key, samples]);
      if ((Array.isArray(schema.required) && schema.required.includes(key)) && samples.length) base[key] = samples[0];
    }
    if (JSON.stringify(base).length > 4096) return values;
    values.push(base);
    if (record(schema.if?.properties)) {
      for (const side of ['then','else']) {
        const branch = schema[side];
        if (!record(branch)) continue;
        const variant = { ...base };
        for (const [key, samples] of fields) {
          const condition = schema.if.properties;
          if (Object.hasOwn(condition, key)) {
            const options = [...fieldValues(condition[key]), ...samples];
            const value = options.find(v => accepts(schema.properties[key], v) === true &&
              accepts(condition[key], v) === (side === 'then'));
            if (value !== undefined) variant[key] = value;
          } else if (Array.isArray(branch.required) && branch.required.includes(key) && samples.length) {
            variant[key] = samples[0];
          }
        }
        if (JSON.stringify(variant).length <= 4096) values.push(variant);
      }
    }
    for (const [key, samples] of fields) {
      for (const value of samples.slice(0, 128)) {
        if (values.length >= 512) break;
        const variant = { ...base, [key]: value };
        if (JSON.stringify(variant).length <= 4096) values.push(variant);
      }
    }
  }
  return values;
}

export function generateExamples(snapshot, output = false) {
  const examples = [], uncovered = [];
  for (const [tool, descriptor] of byName(snapshot)) {
    const schema = output ? descriptor.outputSchema : descriptor.inputSchema;
    const seen = new Set();
    for (const value of nestedValues(schema, { left: 512 })) {
      if (!output && !record(value)) continue;
      const serial = JSON.stringify(value);
      if (seen.has(serial) || accepts(schema, value) !== true) continue;
      seen.add(serial);
      examples.push({ id: tool + (output ? '/out/' : '/in/') + seen.size, tool, [output ? 'response' : 'arguments']: value });
      if (seen.size >= 128) break;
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

const pointerToken = key => key.replaceAll('~', '~0').replaceAll('/', '~1');

// Paths refer to schema nodes so array items remain distinct from properties.
function visitFields(schema, visit, path = '', names = [], values = []) {
  visit({ schema, path, names, values });
  if (!record(schema)) return;
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    const present = values.filter(v => record(v) && Object.hasOwn(v, key)).map(v => v[key]);
    visitFields(prop, visit, path + '/properties/' + pointerToken(key), [...names, key], present);
  }
  if (schema.items !== undefined && !Array.isArray(schema.items)) {
    visitFields(schema.items, visit, path + '/items', names, values.filter(Array.isArray).flat());
  }
}

export function coverage(snapshot, examples) {
  if (!Array.isArray(examples)) throw new Error('Expected examples array');
  const tools = byName(snapshot);
  const checks = examples.length ? compareExamples(snapshot, snapshot, examples) : [];
  const fields = [];
  const excluded = checks.filter(check => check.current !== 'accepted').map(check => ({ id: check.id, status: check.current }));
  for (const [tool, descriptor] of tools) {
    for (const [kind, schema] of [['input', descriptor.inputSchema], ['output', descriptor.outputSchema]]) {
      const values = examples.flatMap((e, i) => e.tool === tool && checks[i].kind === kind && checks[i].current === 'accepted'
        ? [kind === 'input' ? e.arguments : e.response] : []);
      visitFields(schema, field => {
        const node = field.schema;
        const gaps = [];
        if (node == null) gaps.push('schema unavailable');
        if (!field.values.length) gaps.push('no accepted example at path');
        if (record(node)) {
          for (const key of Object.keys(node)) if (!keywords.has(key)) gaps.push('unsupported: ' + key);
          if (Array.isArray(node.enum)) {
            const missing = node.enum.filter(item => !field.values.some(value => isDeepStrictEqual(item, value))).length;
            if (missing) gaps.push('untested enum values: ' + missing);
          }
          if ('if' in node) {
            for (const side of [true, false]) {
              if (!field.values.some(value => accepts(node.if, value) === side)) gaps.push('untested if outcome: ' + side);
            }
          }
          for (const key of ['minimum','maximum','minLength','maxLength','minItems','maxItems']) {
            if (!(key in node)) continue;
            const reached = field.values.some(value => {
              if (key.endsWith('Length')) return typeof value === 'string' && [...value].length === node[key];
              if (key.endsWith('Items')) return Array.isArray(value) && value.length === node[key];
              return typeof value === 'number' && value === node[key];
            });
            if (!reached) gaps.push('untested boundary: ' + key);
          }
        }
        fields.push({ tool, kind, path: field.path, observations: field.values.length, gaps });
      }, '', [], values);
    }
  }
  return { fields, excluded, runtimeBehavior: 'unmeasured' };
}

function fieldMoves(oldTool, newTool) {
  const moves = [];
  for (const [kind, key] of [['input','inputSchema'],['output','outputSchema']]) {
    const index = schema => {
      const fields = new Map();
      visitFields(schema, f => { if (f.path.includes('/properties/') && !f.path.endsWith('/items')) fields.set(f.path, f); });
      return fields;
    };
    const before = index(oldTool[key]), after = index(newTool[key]);
    const added = [...after.values()].filter(f => !before.has(f.path));
    for (const old of before.values()) {
      if (after.has(old.path)) continue;
      const normalize = names => names.flatMap(words).join('');
      const candidates = [];
      for (const next of added) {
        const reasons = [];
        const oldPath = normalize(old.names);
        if (oldPath && oldPath === normalize(next.names)) reasons.push('same normalized field path');
        else if (old.names.at(-1) === next.names.at(-1)) reasons.push('same field name');
        if (typeof old.schema?.description === 'string' && old.schema.description.trim()
          && old.schema.description === next.schema?.description) reasons.push('same description');
        if (reasons.length) candidates.push({ path: next.path, reasons });
      }
      if (candidates.length) moves.push({ kind, from: old.path, candidates });
    }
  }
  return moves;
}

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
      candidates.push({ to, reasons, fieldMoves: fieldMoves(old, current), ...(evidence.length > 0 && { examples: evidence }) });
    }
    removed.push({ from, candidates });
  }
  const changedFields = [];
  for (const [tool, old] of before) {
    const current = after.get(tool);
    if (!current || !isDeepStrictEqual(sourceRoute(old), sourceRoute(current))) continue;
    const moves = fieldMoves(old, current);
    if (moves.length) changedFields.push({ tool, moves });
  }
  return { removed, added, changedFields };
}

export function runImpact(paths) {
  if (paths.length === 3 && paths[0] === 'coverage') {
    console.log(JSON.stringify(coverage(readJsonFile(paths[1]), readJsonFile(paths[2])), null, 2));
    return;
  }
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
// Captured CallToolResult envelopes only. Never invoke tools or echo payloads.
export function checkResults(snapshot, calls) {
  const tools = byName(snapshot);
  if (!Array.isArray(calls) || !calls.length || calls.length > 500)
    throw Error('Expected 1–500 captured calls');
  const ids = new Set();
  return calls.map(call => {
    if (!record(call) || typeof call.id !== 'string' || !call.id || ids.has(call.id) ||
        typeof call.tool !== 'string' || !call.tool) throw Error('Expected unique ids and tool names');
    const {id, tool, result} = call;
    ids.add(id);
    const row = (status, reason) => ({id, tool, status, reason});
    const descriptor = tools.get(tool);
    if (!descriptor) return row('unknown', 'unlisted-tool');
    if (!record(result) || !Array.isArray(result.content) ||
        ('isError' in result && typeof result.isError !== 'boolean'))
      return row('unknown', 'invalid-envelope');
    if (result.isError) return row('unknown', 'tool-error');
    if (!record(descriptor.outputSchema)) return row('unknown', 'no-output-schema');
    if (!Object.hasOwn(result, 'structuredContent')) return row('rejected', 'missing-structured-content');
    const ok = accepts(descriptor.outputSchema, result.structuredContent);
    return ok === null ? row('unknown', 'unresolved-schema') :
      ok ? row('accepted', 'schema-match') : row('rejected', 'schema-mismatch');
  });
}

export function runCheckResults(paths) {
  if (paths.length !== 2) throw Error('Usage: rugsnare check-results <tools.json> <calls.json>');
  let inputs;
  try { inputs = paths.map(file => readJsonFile(file)); }
  catch { throw Error('Cannot read captures or snapshot as JSON'); }
  const results = checkResults(...inputs);
  console.log(JSON.stringify({results}, null, 2));
  process.exitCode = results.some(x => x.status === 'rejected') ? 1 :
    results.some(x => x.status === 'unknown') ? 2 : 0;
}
