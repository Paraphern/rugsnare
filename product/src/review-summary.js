import { createHash } from 'node:crypto';
import { isDeepStrictEqual, TextDecoder } from 'node:util';

// Offline only. Do not feed this function readEvents(): it masks read and parse
// errors as an empty list. Require a retained, bounded JSONL window instead.
export const MAX_REVIEW_BYTES = 16 * 1024 * 1024;
const MAX_RECORDS = 50_000;
const MAX_LINE_BYTES = 512 * 1024;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 1024;
const valid = row => record(row) && Object.hasOwn(row, 'kind') && id(row.kind);

export function parseReviewEvents(jsonl) {
  if (typeof jsonl !== 'string' && !Buffer.isBuffer(jsonl)) {
    throw new TypeError('Expected a local JSONL evidence window.');
  }
  if (Buffer.byteLength(jsonl) > MAX_REVIEW_BYTES) throw new Error('Review window exceeds 16 MiB. Select a smaller window.');
  let text = jsonl;
  if (Buffer.isBuffer(jsonl)) {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(jsonl); }
    catch { throw new Error('Review window must be valid UTF-8.'); }
  }
  const rows = [];
  let start = 0;
  while (start < text.length) {
    if (rows.length >= MAX_RECORDS) throw new Error('Review window exceeds 50000 records.');
    let end = text.indexOf('\n', start);
    if (end < 0) end = text.length;
    const line = text.slice(start, end);
    if (Buffer.byteLength(line) > MAX_LINE_BYTES) throw new Error('Review event exceeds 512 KiB.');
    let row;
    try { row = JSON.parse(line); } catch { /* No source bytes in diagnostics. */ }
    if (!valid(row)) throw new Error('Invalid review event at line ' + (rows.length + 1) + '.');
    rows.push(row);
    start = end + 1;
  }
  if (!rows.length) throw new Error('The review window contains no evidence.');
  return rows;
}

const denials = new Set([
  'access-auth-block', 'access-block', 'revocation-block', 'policy-block',
  'quarantine-call-block', 'kill-switch-block', 'budget-block', 'undeclared-tool-block',
  'batch-reject', 'cross-origin-reject', 'target-block', 'policy-approval-required',
]);
const formatCodes = new Set(['RS_DESCRIPTION_SPACING', 'RS_DESCRIPTION_PERIOD', 'RS_SCHEMA_TITLE']);
const outputWarnings = new Set(['mismatch', 'missing', 'unsupported', 'unavailable', 'invalid-result']);
const uncertain = new Set(['unknown-no-request-id', 'unknown-correlation', 'unknown-no-valid-response', 'unknown-session-ended']);
const outcomes = new Map([['result-received', 'resultReceived'], ['tool-error', 'toolError'], ['rpc-error', 'rpcError']]);
const linked = row => id(row.callId) && id(row.proxySessionId) && id(row.server) && id(row.tool)
  && (row.transport === 'stdio' || row.transport === 'http');
const sameRequest = (a, b) => ['proxySessionId', 'server', 'tool', 'transport', 'mode', 'accessProfile', 'approvedPinHash']
  .every(key => a[key] === b[key]);

// Event counts form a partition. Per-dispatch outcomes are a separate view.
// A held return and its catalog quarantine are two observations, not two calls.
// A submitted request or received result never establishes an external effect.
export function summarizeReviewEvents(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_RECORDS) {
    throw new Error('Provide 1 to 50000 retained review events.');
  }
  const events = { advisories: 0, holds: 0, denials: 0, dispatches: 0, outcomes: 0, unknown: 0, other: 0 };
  const advisories = { wording: 0, formatting: 0, reviewSignal: 0, result: 0, output: 0, target: 0 };
  const holds = { catalogQuarantines: 0, heldReturns: 0 };
  const dispatchOutcomes = { resultReceived: 0, toolError: 0, rpcError: 0, unknown: 0, missing: 0, conflict: 0 };
  const projection = createHash('sha256').update('review-summary/v1\n');
  const links = new Map();
  function count(group, detail = '') {
    events[group]++;
    if (group === 'advisories') advisories[detail]++;
    if (group === 'holds') holds[detail]++;
    // Only fixed labels enter this hash. Avoid even pseudonymous identifiers,
    // free text, event timestamps, tool arguments, response data or raw hashes.
    projection.update(group + '/' + detail + '\n');
  }
  for (const row of rows) {
    if (!valid(row)) throw new Error('Invalid review event.');
    switch (row.kind) {
      case 'description-review':
        if (row.code === 'RS_DESCRIPTION_CHANGED') count('advisories', 'wording');
        else if (formatCodes.has(row.code)) count('advisories', 'formatting');
        else count('unknown');
        break;
      case 'review-signal': count('advisories', 'reviewSignal'); break;
      case 'result-advisory': count('advisories', 'result'); break;
      case 'target-warning': count('advisories', 'target'); break;
      case 'output-review':
        if (outputWarnings.has(row.status)) count('advisories', 'output');
        else count(row.status === 'matched' || row.status === 'no-schema' ? 'other' : 'unknown');
        break;
      case 'argument-review': count(row.decision === 'unknown' ? 'unknown' : 'other'); break;
      case 'tool-returned':
        if (row.held === true) count('holds', 'heldReturns');
        else count(row.held === false ? 'other' : 'unknown');
        break;
      case 'quarantine':
        if (Array.isArray(row.blocked) && row.blocked.length) count('holds', 'catalogQuarantines');
        else count('unknown');
        break;
      case 'call-dispatched':
      case 'call-outcome': {
        const sent = row.kind === 'call-dispatched';
        if (!linked(row) || (sent && row.status !== 'submitted-to-transport')) {
          count('unknown');
          // Incomplete rows cannot confirm a matching pair with a reused ID.
          if (id(row.callId)) {
            const link = links.get(row.callId) ?? { sent: 0, replies: 0 };
            link.bad = true;
            links.set(row.callId, link);
          }
          break;
        }
        const link = links.get(row.callId) ?? { sent: 0, replies: 0 };
        links.set(row.callId, link);
        if (sent) {
          count('dispatches');
          if (link.replies) link.bad = true;
          link.sent++;
          link.request = row;
        } else {
          const outcome = outcomes.get(row.status) ?? (uncertain.has(row.status) ? 'unknown' : 'conflict');
          count('outcomes', outcome);
          link.replies++;
          if (!link.request || !sameRequest(link.request, row)) link.bad = true;
          link.outcome = outcome;
        }
        break;
      }
      default: count(denials.has(row.kind) ? 'denials' : 'other');
    }
  }
  let unpairedOutcomes = 0;
  for (const link of links.values()) {
    const conflict = link.bad || link.sent !== 1 || link.replies > 1 || link.outcome === 'conflict';
    const status = conflict ? 'conflict' : link.outcome ?? 'missing';
    dispatchOutcomes[status] += link.sent;
    if (conflict) unpairedOutcomes += link.replies;
    projection.update(status + '/' + link.sent + '/' + link.replies + '\n');
  }
  return {
    format: 'review-summary/v1', records: rows.length, events, advisories, holds,
    dispatchOutcomes, unpairedOutcomes, projectionSha256: projection.digest('hex'),
  };
}

// Recompute against the retained window. This checks the count projection,
// not origin, log completeness, signatures, or the integrity of discarded data.
export function verifyReviewSummary(rows, report) {
  return record(report) && isDeepStrictEqual(summarizeReviewEvents(rows), report);
}
