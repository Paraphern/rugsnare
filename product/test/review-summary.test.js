import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReviewEvents, summarizeReviewEvents, verifyReviewSummary, MAX_REVIEW_BYTES } from '../src/review-summary.js';

const context = {
  proxySessionId: 'private-session', server: 'private-server', tool: 'private-tool', callId: 'private-id',
  mode: 'enforce', transport: 'http', approvedPinHash: 'private-pin', accessProfile: 'private-profile',
};
const sent = { ...context, kind: 'call-dispatched', status: 'submitted-to-transport' };
const result = { ...context, kind: 'call-outcome', status: 'result-received' };
const sum = counts => Object.values(counts).reduce((a, b) => a + b, 0);

test('summary reconciles local event rows and protects private identifiers and payloads', () => {
  const events = [
    { kind: 'description-review', code: 'RS_DESCRIPTION_SPACING', message: 'private-text' },
    { kind: 'description-review', code: 'RS_DESCRIPTION_PERIOD' },
    { kind: 'description-review', code: 'RS_DESCRIPTION_CHANGED' },
    { kind: 'review-signal', rule: 'private-rule' }, { kind: 'result-advisory' },
    { kind: 'tool-returned', held: true }, { kind: 'tool-returned', held: false },
    { kind: 'quarantine', blocked: [{ tool: 'private-tool' }, { tool: 'another-private-tool' }] },
    { kind: 'quarantine-call-block', reason: 'tool-returned' }, { kind: 'revocation-block' },
    { kind: 'call', args: { value: 'private-value' } }, sent, result,
    { ...context, kind: 'output-review', status: 'mismatch' },
    { ...context, kind: 'output-review', status: 'matched' },
    { kind: 'argument-review', decision: 'unknown' }, { kind: 'target-warning' },
    { kind: 'target-block' }, { kind: 'policy-approval-required' },
  ];
  const rows = parseReviewEvents(Buffer.from(events.map(row => JSON.stringify(row)).join('\r\n') + '\r\n'));
  const original = structuredClone(rows);
  const report = summarizeReviewEvents(rows);
  assert.deepEqual(rows, original);
  assert.deepEqual(report.events, { advisories: 7, holds: 2, denials: 4, dispatches: 1, outcomes: 1, unknown: 1, other: 3 });
  assert.deepEqual(report.advisories, { wording: 1, formatting: 2, reviewSignal: 1, result: 1, output: 1, target: 1 });
  assert.equal(sum(report.events), rows.length);
  assert.equal(sum(report.holds), report.events.holds);
  assert.equal(sum(report.advisories), report.events.advisories);
  assert.equal(sum(report.dispatchOutcomes), report.events.dispatches);
  assert.equal(report.dispatchOutcomes.resultReceived, 1);
  assert.doesNotMatch(JSON.stringify(report), /private-/);
  const anonymized = JSON.parse(JSON.stringify(rows).replaceAll('private-', 'other-'));
  assert.deepEqual(summarizeReviewEvents(anonymized), report);
});

test('verification uses retained rows and catches edited summaries, extra fields or reordered observations', () => {
  const rows = [sent, result, { kind: 'policy-block' }];
  const summary = summarizeReviewEvents(rows);
  assert.equal(verifyReviewSummary(rows, JSON.parse(JSON.stringify(summary))), true);
  assert.equal(verifyReviewSummary(rows, { ...summary, records: 5 }), false);
  assert.equal(verifyReviewSummary(rows, { ...summary, projectionSha256: '0'.repeat(64) }), false);
  assert.equal(verifyReviewSummary(rows, { ...summary, detail: 'private-value' }), false);
  assert.equal(verifyReviewSummary([rows[2], sent, result], summary), false);
  assert.equal(verifyReviewSummary(rows.slice(1), summary), false);
  assert.equal(verifyReviewSummary(rows, null), false);
});

test('missing evidence, unknown replies, orphan outcomes and reused or conflicting bindings stay separate', () => {
  const one = rows => summarizeReviewEvents(rows);
  assert.equal(one([sent]).dispatchOutcomes.missing, 1);
  assert.equal(one([result]).unpairedOutcomes, 1);
  for (const [status, key] of [
    ['unknown-no-request-id', 'unknown'], ['unknown-correlation', 'unknown'],
    ['unknown-session-ended', 'unknown'], ['unknown-no-valid-response', 'unknown'],
    ['tool-error', 'toolError'], ['rpc-error', 'rpcError'], ['unrecognized', 'conflict'],
  ]) assert.equal(one([sent, { ...result, status }]).dispatchOutcomes[key], 1);
  for (const rows of [
    [result, sent], [sent, result, result], [sent, sent, result],
    [sent, { ...result, proxySessionId: 'other' }], [sent, { ...result, server: 'other' }],
    [sent, { ...result, approvedPinHash: 'other' }], [sent, { ...result, tool: undefined }],
  ]) {
    const report = one(rows);
    assert.equal(report.dispatchOutcomes.conflict, report.events.dispatches);
    assert.equal(report.dispatchOutcomes.resultReceived, 0);
  }
  const different = one([sent, { ...result, callId: 'other' }]);
  assert.equal(different.dispatchOutcomes.missing, 1);
  assert.equal(different.unpairedOutcomes, 1);
  const invalid = one([{ kind: 'call-dispatched' }, { kind: 'call-outcome' }]);
  assert.equal(invalid.events.unknown, 2);
  assert.equal(invalid.events.dispatches, 0);
});

test('concurrent calls can finish out of order and aggregate by their own bindings', () => {
  const other = { ...context, transport: 'stdio', callId: 'another-private-id' };
  const report = summarizeReviewEvents([sent, { ...sent, ...other }, { ...result, ...other }, result]);
  assert.equal(report.events.dispatches, 2);
  assert.equal(report.dispatchOutcomes.resultReceived, 2);
  assert.equal(report.unpairedOutcomes, 0);
});

test('invalid, empty or oversized windows fail visibly without echoing source', () => {
  for (const value of ['', 'null', '[]', '{}', 0, '{"private-":', Buffer.from([255]), '{"kind":"ok"}\n\n']) {
    assert.throws(() => parseReviewEvents(value), error => !/private-/.test(error.message));
  }
  assert.throws(() => parseReviewEvents('x'.repeat(512 * 1024 + 1)), /512 KiB/);
  assert.throws(() => parseReviewEvents(Buffer.alloc(MAX_REVIEW_BYTES + 1)), /16 MiB/);
  assert.throws(() => summarizeReviewEvents(new Array(50001)), /50000/);
  assert.throws(() => summarizeReviewEvents([]), /retained/);
  assert.throws(() => summarizeReviewEvents([{}]), /Invalid/);
});
