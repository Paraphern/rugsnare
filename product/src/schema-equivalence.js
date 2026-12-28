import { isDeepStrictEqual as equal } from 'node:util';

// Compare complete schemas only. This annotation cannot authorize a request,
// replace the original schema, or establish that a client accepts the new form.
const dialects = new Set([
  'http://json-schema.org/draft-07/schema#',
  'https://json-schema.org/draft/2019-09/schema',
  'https://json-schema.org/draft/2020-12/schema'
]);
const types = new Set(['string', 'integer', 'number', 'object', 'boolean', 'array', 'null']);
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x)
  && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const scalar = x => x === null || typeof x === 'boolean' || typeof x === 'string'
  || (Number.isFinite(x) && (!Number.isInteger(x) || Number.isSafeInteger(x)) && !Object.is(x, -0));
const distinct = values => Array.isArray(values) && new Set(values).size === values.length;
const sameKeys = (a, b) => Object.keys(a).length === Object.keys(b).length
  && Object.keys(a).every(k => Object.hasOwn(b, k));

// Limit the proof to bounded JSON. Reject sparse arrays and non-data fields.
function plainJSON(root) {
  let remaining = 12000;
  function visit(x, depth) {
    if (--remaining < 0 || depth > 64) return false;
    if (scalar(x)) return true;
    if (!Array.isArray(x) && !record(x)) return false;
    const keys = Object.keys(x);
    if (Array.isArray(x) && (x.length !== keys.length || keys.some((k, i) => k !== String(i)))) return false;
    return keys.every(k => {
      const field = Object.getOwnPropertyDescriptor(x, k);
      return Object.hasOwn(field, 'value') && visit(field.value, depth + 1);
    });
  }
  return visit(root, 0);
}

// Follow the frozen ATR727 comparison: ordered pair, null last, both branches bare.
function nullablePair(a, b) {
  return Object.hasOwn(a, 'type') && Array.isArray(a.type) && a.type.length === 2
    && types.has(a.type[0]) && a.type[0] !== 'null' && a.type[1] === 'null'
    && !Object.hasOwn(a, 'anyOf') && !Object.hasOwn(b, 'type') && Object.hasOwn(b, 'anyOf')
    && equal(b.anyOf, [{ type: a.type[0] }, { type: 'null' }]);
}

function validUnchanged(key, value, root) {
  switch (key) {
    case '$schema': return root && dialects.has(value);
    case 'type': return types.has(value) ||
      (distinct(value) && value.length > 0 && value.every(x => types.has(x)));
    case 'required': return distinct(value) && value.every(x => typeof x === 'string');
    case 'title': case 'description': case 'format': case '$comment': return typeof value === 'string';
    case 'examples': return Array.isArray(value);
    case 'default': case 'const': return true;
    case 'readOnly': case 'writeOnly': case 'deprecated': case 'uniqueItems': return typeof value === 'boolean';
    case 'minimum': case 'maximum': case 'exclusiveMinimum': case 'exclusiveMaximum': return Number.isFinite(value);
    case 'multipleOf': return Number.isFinite(value) && value > 0;
    case 'minLength': case 'maxLength': case 'minItems': case 'maxItems':
    case 'minProperties': case 'maxProperties': return Number.isSafeInteger(value) && value >= 0;
    default: return false;
  }
}

export function schemaEquivalence(before, after) {
  if (!record(before) || !record(after) || !plainJSON(before) || !plainJSON(after)) return null;
  let nullable = false, enumOrder = false;
  function compare(a, b, root = false) {
    if (!record(a) || !record(b)) return false;
    if (nullablePair(a, b) || nullablePair(b, a)) {
      nullable = true;
      a = { ...a };
      b = { ...b };
      delete a.type;
      delete b.type;
      delete a.anyOf;
      delete b.anyOf;
    }
    if (!sameKeys(a, b)) return false;
    return Object.keys(a).every(key => {
      const x = a[key], y = b[key];
      switch (key) {
        case 'enum': {
          if (!distinct(x) || !distinct(y) || !x.length || x.length !== y.length || !x.every(scalar)) return false;
          const members = new Set(y);
          if (!x.every(v => members.has(v))) return false;
          if (!equal(x, y)) enumOrder = true;
          return true;
        }
        case 'properties':
          return record(x) && record(y) && sameKeys(x, y) && Object.keys(x).every(k => compare(x[k], y[k]));
        case 'items': case 'additionalProperties':
          return typeof x === 'boolean' ? x === y : compare(x, y);
        case 'anyOf': case 'oneOf': case 'allOf':
          return Array.isArray(x) && Array.isArray(y) && x.length > 0 && x.length === y.length
            && x.every((entry, i) => compare(entry, y[i]));
        default: return equal(x, y) && validUnchanged(key, x, root);
      }
    });
  }
  if (!compare(before, after, true)) return null;
  if (nullable && enumOrder) return { code: 'RS_SCHEMA_NOTATION', message: 'Only nullable type notation and enum order changed. Review client compatibility.' };
  if (nullable) return { code: 'RS_NULLABLE_NOTATION', message: 'Only nullable type notation changed. Review client compatibility.' };
  if (enumOrder) return { code: 'RS_ENUM_ORDER', message: 'Only the order of the same scalar enum choices changed. Review client display or selection defaults.' };
  return null;
}
