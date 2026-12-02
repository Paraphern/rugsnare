import { isDeepStrictEqual } from 'node:util';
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
  'enum', 'const', 'title', 'description', 'default', 'examples']);

// Evaluate a deliberately small, dialect-independent subset. An unsupported
// or malformed constraint can never be evidence of compatibility.
function accepts(schema, value) {
  if (typeof schema === 'boolean') return schema;
  if (!record(schema) || Object.keys(schema).some(key => !keywords.has(key))) return null;
  if (Object.hasOwn(schema, '$schema') && !dialects.has(schema.$schema)) return null;
  if ('type' in schema) {
    if (!types.has(schema.type)) return null;
    if (!types.get(schema.type)(value)) return false;
  }
  if ('enum' in schema) {
    if (!Array.isArray(schema.enum) || !schema.enum.length) return null;
    if (!schema.enum.some(item => isDeepStrictEqual(item, value))) return false;
  }
  if ('const' in schema && !isDeepStrictEqual(schema.const, value)) return false;
  const checks = [];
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

export function runImpact(paths) {
  if (paths.length !== 3) throw new Error('Usage: rugsnare impact <reviewed.tools.json> <candidate.tools.json> <examples.json>');
  const inputs = paths.map(file => {
    try { return readJsonFile(file); }
    catch { throw new Error(`Cannot read valid JSON from ${file}`); }
  });
  const results = compareExamples(...inputs);
  console.log(JSON.stringify({ examples: results }, null, 2));
  process.exitCode = results.some(r => r.status === 'breaking') ? 1 : results.some(r => r.status === 'unknown') ? 2 : 0;
}
