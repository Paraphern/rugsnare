import { sourceRoute } from './pins.js';
import { label, rpcError } from './diagnostics.js';
import { logEvent } from './events.js';

// Compare the advertised route *within* a public name on discovery.
// A malformed route cannot count as two matching absences. These fields
// describe the server's claim, not an authenticated upstream identity.
export function routeChanged(pin, tool) {
  const route = sourceRoute(tool);
  if (!route && Object.hasOwn(tool._meta ?? {}, 'app.1mcp/route')) return true;
  if (!route) return Object.hasOwn(pin, 'route');
  return pin.route?.server !== route.server || pin.route?.upstreamIdentity !== route.upstreamIdentity;
}

// One tracker per upstream proxy. Only complete, unambiguous listings in the
// same discovery scope can establish a gap. This state never grants access.
export function createReturnGuard({ server, mode, transport, proxySessionId,
  cwd, approvedPinHash, writeNotice, holdOnReturn }) {
  const seen = new Set();
  const absent = new Set();
  const held = new Set();
  // A partial page can narrow the last complete view, never expand it.
  // Default mode keeps its pre-discovery checks. Holds require a first list.
  let matched = holdOnReturn ? new Map() : null;
  let pending;
  function invalidate() {
    abandon();
    matched = new Map();
  }
  function check(tool, issued, applied) {
    if (mode !== 'enforce') return;
    const refreshing = holdOnReturn && (issued !== applied || pending !== undefined);
    if (!refreshing && (matched === null || matched.get(tool) === true)) return;
    const reason = refreshing ? 'catalog-refreshing' : 'catalog-unavailable';
    logEvent({ kind: 'quarantine-call-block', server, tool, reason }, cwd);
    return rpcError(reason, refreshing ? {} : {
      message: 'A complete catalog has not confirmed this tool.',
      action: 'Refresh tools/list from the first page and finish all pages before trying again.',
    });
  }
  function abandon() { pending = undefined; }
  function newSession() {
    abandon();
    seen.clear();
    absent.clear();
    // A client handshake is not an operator decision. Keep holds until exit.
  }

  function page(verdicts, cursor, next) {
    if (cursor == null) {
      pending = { names: new Map(), cursors: new Set() };
      if (matched === null || holdOnReturn) matched = new Map();
    }
    if (!pending || pending.next !== (cursor ?? undefined)) return invalidate();
    if (next != null) {
      if (pending.cursors.has(next) || pending.cursors.size >= 99) return invalidate();
      pending.cursors.add(next);
    }
    pending.next = next;
    for (const { tool, status } of verdicts) {
      // HTTP comparison reports REMOVED relative to a page, not the full list.
      if (status === 'REMOVED') continue;
      const name = typeof tool === 'string' ? tool : tool.name;
      if (pending.names.has(name) || pending.names.size >= 10000) return invalidate();
      if (status !== 'UNCHANGED') matched.delete(name);
      pending.names.set(name, status === 'UNCHANGED');
    }
    if (next != null) return;
    const { names } = pending;
    matched = names;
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
  function snapshot(verdicts, newerHostList) {
    const client = pending;
    const hostMatches = matched;
    try {
      page(verdicts);
    } finally {
      pending = client;
      // The private answer can record a gap, but cannot undo a later
      // host-side denial while the host is still walking its pages.
      if (newerHostList) matched = hostMatches;
    }
  }
  return { page, snapshot, invalidate, check, newSession,
    failed: holdOnReturn ? invalidate : abandon, held: name => held.has(name) };
}
