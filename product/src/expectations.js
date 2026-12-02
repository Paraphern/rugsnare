import { isDeepStrictEqual } from 'node:util';

const missing = Symbol('missing');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const pointer = path => typeof path === 'string' && (path === '' || path.startsWith('/')) && !/~(?![01])/.test(path);

function read(root, path) {
  let value = root;
  for (const token of path.split('/').slice(1)) {
    const key = token.replaceAll('~1', '/').replaceAll('~0', '~');
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return missing;
    value = value[key];
  }
  return value;
}

export function validateExpectations(rules) {
  const ids = new Set();
  if (!Array.isArray(rules) || !rules.length) throw new Error('Expected a non-empty expectations array');
  for (const rule of rules) {
    if (!object(rule) || typeof rule.id !== 'string' || !rule.id || ids.has(rule.id)
      || typeof rule.tool !== 'string' || !rule.tool || !object(rule.arguments) || !pointer(rule.path)) {
      throw new Error('Each expectation needs a unique id, tool, arguments and JSON Pointer path');
    }
    ids.add(rule.id);
    const ops = ['equals', 'equalsPath', 'origin'].filter(key => Object.hasOwn(rule, key));
    if (ops.length !== 1 || Object.keys(rule).some(key => !['id','tool','arguments','path',...ops,'tolerance'].includes(key))
      || (ops[0] === 'equalsPath' && !pointer(rule.equalsPath))
      || ('tolerance' in rule && (!Number.isFinite(rule.equals) || !Number.isFinite(rule.tolerance) || rule.tolerance < 0))) {
      throw new Error('Invalid expectation operator or tolerance');
    }
    if (ops[0] === 'origin') {
      let url;
      try { url = new URL(rule.origin); } catch { throw new Error('Invalid expected URL origin'); }
      if (!['https:', 'http:'].includes(url.protocol) || url.origin !== rule.origin) throw new Error('Expected an exact HTTP(S) origin');
    }
  }
  return rules;
}

function matches(rule, result) {
  const actual = read(result, rule.path);
  if (actual === missing) return false;
  if ('origin' in rule) {
    try { return typeof actual === 'string' && new URL(actual).origin === rule.origin; } catch { return false; }
  }
  if ('tolerance' in rule) return Number.isFinite(actual) && Math.abs(actual - rule.equals) <= rule.tolerance;
  return isDeepStrictEqual(actual, 'equalsPath' in rule ? read(result, rule.equalsPath) : rule.equals);
}

export function checkExpectations(rules, calls) {
  return rules.map(rule => {
    const selected = calls.filter(({ entry }) => entry.tool === rule.tool && isDeepStrictEqual(entry.args ?? {}, rule.arguments));
    let status = selected.length ? 'passed' : 'unknown';
    for (const { entry, live, skipped } of selected) {
      if (skipped || entry.truncated || !entry.ok || entry.result?.isError || !matches(rule, entry.result)
        || !live?.result || live.error || live.result.isError) {
        status = 'unknown';
      } else if (!matches(rule, live.result)) {
        status = 'breaking';
        break;
      }
    }
    return { id: rule.id, tool: rule.tool, status };
  });
}
