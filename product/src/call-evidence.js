import crypto from 'node:crypto';
import { logEvent } from './events.js';

// Only valid response envelopes count as replies; a result may still be a
// fabricated server claim. Neither transport submission nor a reply proves
// a remote side effect occurred.
export function responseStatus(msg, id) {
  if (!msg || msg.jsonrpc !== '2.0' || msg.id !== id || Object.hasOwn(msg, 'method')) return null;
  const result = Object.hasOwn(msg, 'result'), error = Object.hasOwn(msg, 'error');
  if (result === error) return null;
  if (error && (!msg.error || typeof msg.error.code !== 'number' || typeof msg.error.message !== 'string')) return null;
  return error ? 'rpc-error' : msg.result?.isError === true ? 'tool-error' : 'result-received';
}

const validId = id => typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));

export function createCallEvidence({ cwd, server, transport, mode, proxySessionId, accessProfile, approvedPinHash, onCorrelationLost, onResult }) {
  const pending = new Map();
  let correlationDisabled = false;
  const seenIds = new Set();
  function log(kind, entry, status) {
    logEvent({ kind, server, transport, mode, proxySessionId, accessProfile: accessProfile ?? null,
      tool: entry.tool, callId: entry.callId, approvedPinHash: entry.approvedPinHash, status }, cwd);
  }
  function dispatched(msg) {
    if (transport === 'stdio' && !correlationDisabled) {
      // Include *all* forwarded request ids, not only tool calls. Reused
      // request ids (even after completion) can admit ambiguous late replies.
      for (const request of Array.isArray(msg) ? msg : [msg]) {
        if (!request?.method || !validId(request.id)) continue;
        if (seenIds.has(request.id) || seenIds.size >= 4096) {
          correlationDisabled = true;
          for (const p of pending.values()) log('call-outcome', p, 'unknown-correlation');
          pending.clear();
          seenIds.clear();
          // Even without a safe reply ID, the operator should know that
          // future outcomes and disconnects cannot be attributed reliably.
          try { onCorrelationLost?.(); } catch { /* diagnostics are best effort */ }
          break;
        }
        seenIds.add(request.id);
      }
    }
    if (msg?.method !== 'tools/call' || typeof msg.params?.name !== 'string') return null;
    const entry = { callId: crypto.randomUUID(), tool: msg.params.name, approvedPinHash: approvedPinHash(msg.params.name) ?? null };
    log('call-dispatched', entry, 'submitted-to-transport');
    if (!validId(msg.id)) {
      log('call-outcome', entry, 'unknown-no-request-id');
      return null;
    }
    if (transport === 'stdio') {
      // Reusing an outstanding id or exhausting the bounded map makes
      // correlation unsafe. Preserve dispatch records, stop attributing
      // replies rather than guessing, and report unknown outcomes.
      if (correlationDisabled || pending.has(msg.id) || pending.size >= 4096) {
        correlationDisabled = true;
        for (const p of pending.values()) log('call-outcome', p, 'unknown-correlation');
        pending.clear();
        log('call-outcome', entry, 'unknown-correlation');
        return null;
      }
      pending.set(msg.id, entry);
    }
    return { entry, id: msg.id };
  }
  function outcome(entry, msg, status) {
    log('call-outcome', entry, status);
    // Review only a correlated successful reply, using the original call's
    // binding. A failed diagnostic must not turn a completed call into a retry.
    if (status === 'result-received' && onResult) {
      try { onResult(entry, msg.result); } catch { /* advisory only */ }
    }
  }
  function finish(tracker, msg) {
    if (!tracker) return;
    outcome(tracker.entry, msg, responseStatus(msg, tracker.id) ?? 'unknown-no-valid-response');
  }
  function receive(msg) {
    if (!msg || !pending.has(msg.id)) return;
    const status = responseStatus(msg, msg.id);
    const entry = pending.get(msg.id);
    if (!status) {
      // A server-initiated request may use the same id in the other direction.
      if (Object.hasOwn(msg, 'method')) return;
      // The client gets one explicit unknown result for this malformed
      // envelope. Do not report the same call again at disconnect.
      pending.delete(msg.id);
      log('call-outcome', entry, 'unknown-no-valid-response');
      return 'unknown-no-valid-response';
    }
    pending.delete(msg.id);
    outcome(entry, msg, status);
  }
  function close() {
    // Reuse the bounded evidence map. Never synthesize a reply for a
    // notification, private discovery request or ambiguous/reused ID.
    const unanswered = [];
    for (const [id, entry] of pending) {
      log('call-outcome', entry, 'unknown-session-ended');
      unanswered.push(id);
    }
    pending.clear();
    return unanswered;
  }
  return { dispatched, finish, receive, close, pendingCall: id => pending.has(id) };
}
