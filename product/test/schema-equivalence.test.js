import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaEquivalence } from '../src/schema-equivalence.js';

const type = (base = 'string') => ({ type: [base, 'null'] });
const branches = (base = 'string') => ({ anyOf: [{ type: base }, { type: 'null' }] });
const object = part => ({ type: 'object', properties: { id: part }, required: ['id'], additionalProperties: false });
const order = (values = ['a', 'b']) => ({ enum: values });
function assertPair(a, b, expected) {
  const saved = structuredClone([a, b]);
  for (const [first, second] of [[a, b], [b, a]]) {
    const result = schemaEquivalence(first, second);
    if (expected === null) assert.equal(result, null);
    else {
      assert.equal(result.code, expected);
      assert.match(result.message, /Review/);
      assert.deepEqual(Object.keys(result).sort(), ['code', 'message']);
    }
  }
  assert.deepEqual([a, b], saved);
}

test('ATR727 control accepts only ordered nullable type rewrites in either direction', () => {
  for (const base of ['string', 'integer', 'number', 'array', 'object', 'boolean']) {
    const old = { ...type(base), description: 'Unchanged field' };
    const next = { ...branches(base), description: 'Unchanged field' };
    assertPair(object(old), object(next), 'RS_NULLABLE_NOTATION');
    assertPair(object({ type: 'array', items: old }), object({ type: 'array', items: next }), 'RS_NULLABLE_NOTATION');
    assertPair({ allOf: [object(old), object(old)] }, { allOf: [object(next), object(next)] }, 'RS_NULLABLE_NOTATION');
  }
});

test('same distinct scalar choices, nested arrays and mixed notation', () => {
  const old = order([false, null, '1', 1, 'private']);
  const next = order(['private', 1, false, '1', null]);
  assertPair(object(old), object(next), 'RS_ENUM_ORDER');
  assertPair({ items: object(old) }, { items: object(next) }, 'RS_ENUM_ORDER');
  assertPair({ properties: { x: old, y: type() } }, { properties: { y: branches(), x: next } }, 'RS_SCHEMA_NOTATION');
  assert.doesNotMatch(JSON.stringify(schemaEquivalence(old, next)), /private/);
});

test('additional edits and data that resembles a schema stay under full review', () => {
  const a = object(type());
  for (const extra of [{ description: 'changed' }, { required: ['other'] }, { additionalProperties: true },
    { $schema: 'http://json-schema.org/draft-07/schema#' }, { title: 'changed' }, { minimum: 1 }]) {
    assertPair(a, { ...object(branches()), ...extra }, null);
  }
  for (const key of ['default', 'const', 'examples']) {
    assertPair({ ...a, [key]: [type()] }, { ...object(branches()), [key]: [branches()] }, null);
    assertPair({ [key]: [order()] }, { [key]: [order(['b', 'a'])] }, null);
  }
  assertPair({ ...a, properties: { enum: type() } }, { ...a, properties: { enum: branches() } }, 'RS_NULLABLE_NOTATION');
  assertPair({ ...a, required: ['x', 'y'] }, { ...object(branches()), required: ['y', 'x'] }, null);
  assertPair({ properties: { id: type(), x: order() } }, { properties: { id: branches(), x: order(['b', 'c']) } }, null);
});

test('no equivalence label on equal schemas, non-bare unions, lost null, or changed enum values', () => {
  assertPair(type(), type(), null);
  assertPair({ type: 'object', properties: {} }, { properties: {}, type: 'object' }, null);
  for (const changed of [{ type: 'string' }, branches('integer'), { oneOf: branches().anyOf },
    { anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }] },
    { anyOf: [{ type: 'null' }, { type: 'string' }] }, { ...branches(), type: 'string' },
    { anyOf: [...branches().anyOf, { type: 'number' }] }]) assertPair(type(), changed, null);
  for (const changed of [['a'], ['a', 'b', 'c'], ['b', 'b'], ['a', 'B']]) assertPair(order(), order(changed), null);
  assertPair(order([1, '2']), order(['1', 2]), null);
  assertPair(order([{}, 'a']), order(['a', {}]), null);
});

test('unknown dialects, references, invalid sibling constraints and unsupported extensions fail closed', () => {
  for (const extra of [{ $schema: 'urn:other' }, { $ref: '#/definitions/user' }, { custom: true },
    { required: ['id', 'id'] }, { minLength: -1 }, { type: 'invalid' }, { enum: [] }, { properties: [] },
    { oneOf: [] }, { items: { $dynamicRef: '#node' } }, { default: undefined }]) {
    assertPair({ ...object(type()), ...extra }, { ...object(branches()), ...extra }, null);
  }
  for (const value of [null, 1, false, [], 'invalid']) assert.equal(schemaEquivalence(value, type()), null);
  const circular = type();
  circular.items = circular;
  assert.equal(schemaEquivalence(circular, branches()), null);
  const nested = object(type());
  let node = nested;
  for (let i = 0; i < 80; i++) node = node.items = {};
  assert.equal(schemaEquivalence(nested, object(branches())), null);
});
