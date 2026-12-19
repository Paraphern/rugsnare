import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approvalDigest, approvalFormat } from '../src/approval-binding.js';
import { surfaceHash } from '../src/hash.js';

const file = new URL('../../repro/approval-binding/vectors.json', import.meta.url);
const { format, cases } = JSON.parse(readFileSync(file, 'utf8'));
const records = new Map(cases.map(({ id, record }) => [id, record]));
const baseline = records.get('baseline');
const change = tool => ({ ...baseline, tool: { ...baseline.tool, ...tool } });

test('approval binding v1 agrees with the frozen digest and rejection vectors', () => {
  assert.equal(approvalFormat, 'rugsnare.approval/1');
  assert.equal(format, approvalFormat);
  assert.equal(records.size, cases.length);
  assert.equal(cases.filter(c => c.expected === null).length, 9);
  assert.equal(cases.filter(c => c.expected !== null).length, 20);
  for (const { id, record, expected } of cases) {
    if (expected === null) assert.throws(() => approvalDigest(record), TypeError, id);
    else assert.equal(approvalDigest(record), expected, id);
  }
});

test('only reordered keys match the baseline across the supported vectors', () => {
  const values = new Map(cases.filter(c => c.expected !== null)
    .map(c => [c.id, approvalDigest(c.record)]));
  assert.equal(values.get('key-order'), values.get('baseline'));
  assert.equal(new Set(values.values()).size, values.size - 1);
  const a = change({ _meta: { label: 'a', detail: { x: 2, y: 1 } } });
  const b = change({ _meta: { detail: { y: 1, x: 2 }, label: 'a' } });
  assert.equal(approvalDigest(a), approvalDigest(b));
});

test('PIN-SPEC §3.2 remains independent of the approval evidence', () => {
  for (const id of ['output-only', 'annotation-only', 'title-only', 'metadata-only',
    'same-name-other-upstream', 'scope', 'original-name', 'target', 'policy-revision']) {
    const current = records.get(id);
    assert.equal(surfaceHash([current.tool]), surfaceHash([baseline.tool]), id);
    assert.notEqual(approvalDigest(current), approvalDigest(baseline), id);
  }
});

test('unsupported values cannot silently collapse to a supported binding', () => {
  const sparse = Array(2);
  const inherited = Object.create({ name: 'lookup' });
  const hidden = Object.defineProperty({}, 'hidden', { value: true });
  const get = () => { throw new Error('an accessor was invoked'); };
  const accessor = Object.defineProperty({}, 'key', { get, enumerable: true });
  const cycle = {};
  cycle.ref = cycle;
  for (const value of [undefined, NaN, Infinity, 42n, () => {}, Symbol(), new Date(), new Map(),
    { [Symbol()]: 1 }, { ['\udfff']: 1 }, sparse, inherited, hidden, accessor, cycle]) {
    assert.throws(() => approvalDigest(change({ _meta: value })), TypeError);
  }
  for (const context of [null, {}, false, { ...baseline, tool: {} }, { ...baseline, scope: 1 }]) {
    assert.throws(() => approvalDigest(context), TypeError);
  }
});
