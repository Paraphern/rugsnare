import { label } from './diagnostics.js';
import { logEvent } from './events.js';

// One tracker per upstream proxy. Only complete, unambiguous listings in the
// same discovery scope can establish a gap. This state never grants access.
export function createReturnGuard({ server, mode, transport, proxySessionId,
  cwd, approvedPinHash, writeNotice, holdOnReturn }) {
  const seen = new Set();
  const absent = new Set();
  const held = new Set();
  let pending;
  function abandon() { pending = undefined; }
  function newSession() {
    abandon();
    seen.clear();
    absent.clear();
    // A client handshake is not an operator decision. Keep holds until exit.
  }

  function page(verdicts, cursor, next) {
    if (cursor == null) pending = { names: new Map(), cursors: new Set() };
    if (!pending || pending.next !== (cursor ?? undefined)) return abandon();
    if (next != null) {
      if (pending.cursors.has(next) || pending.cursors.size >= 99) return abandon();
      pending.cursors.add(next);
    }
    pending.next = next;
    for (const { tool, status } of verdicts) {
      // HTTP comparison reports REMOVED relative to a page, not the full list.
      if (status === 'REMOVED') continue;
      const name = typeof tool === 'string' ? tool : tool.name;
      if (pending.names.has(name) || pending.names.size >= 10000) return abandon();
      pending.names.set(name, status === 'UNCHANGED');
    }
    if (next != null) return;
    const { names } = pending;
    abandon();

    // Hold from confirmed removal. The first page of a later catalog may
    // already contain the name, before we can report a completed return.
    for (const name of seen) {
      if (names.has(name)) continue;
      absent.add(name);
      if (holdOnReturn) held.add(name);
    }
    for (const [tool, matches] of names) {
      if (!approvedPinHash(tool)) continue;
      const returning = absent.delete(tool);
      if (!matches) continue; // existing DRIFT alert, any hold survives
      seen.add(tool);
      if (!returning) continue;
      const blocked = held.has(tool);
      logEvent({ kind: 'tool-returned', server, tool, mode, transport, proxySessionId, held: blocked }, cwd);
      const action = blocked ? 'Held until operator review and proxy restart.' : 'Access checks still apply.';
      try {
        writeNotice(`[rugsnare] TOOL-RETURNED: ${label(server)}/${label(tool)} matches its approved pin after an absence. ${action}`);
      } catch { /* A diagnostic cannot change the dispatch decision. */ }
    }
    return true;
  }
  // Internal stdio refreshes arrive as one validated list and have their
  // own cursor chain. Never consume a client's in-progress pages here.
  function snapshot(verdicts) {
    const client = pending;
    try { page(verdicts); } finally { pending = client; }
  }
  return { page, snapshot, abandon, newSession, held: name => held.has(name) };
}
