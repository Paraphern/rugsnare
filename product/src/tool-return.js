import { openReturnStore } from './return-store.js';
import { toolHash, outputHash } from './hash.js';
import { sourceRoute, annotationsEqual } from './pins.js';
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
  cwd, approvedPinHash, writeNotice, holdOnReturn, returnScope, accessProfile, endpoint, serverPin }) {
  if (returnScope !== undefined && (mode !== 'enforce' || !holdOnReturn || !serverPin)) {
    throw new Error('Persistent return holds require enforce mode, hold-on-return and signed tool definitions.');
  }
  const store = returnScope === undefined ? null : openReturnStore({
    cwd, server, scope: returnScope, accessProfile, endpoint, serverPin,
  });
  const seen = new Set();
  const absent = new Set();
  const held = new Set(store?.initial.filter(row => row.held).map(row => row.tool));
  let unavailable = false;
  function failedStore() {
    unavailable = true;
    try { writeNotice('[rugsnare] Return state unavailable. Check the signed pins, lock and checkpoint before restarting.'); }
    catch { /* The denial does not depend on diagnostic delivery. */ }
  }
  function begin() {
    if (!store || unavailable) return;
    try { store.begin(); } catch { failedStore(); }
  }
  function beforeDispatch(msg) {
    if (!store || msg?.method !== 'tools/call') return;
    const tool = msg.params?.name;
    let reason;
    if (!unavailable) {
      try { reason = store.inspect(tool); } catch { failedStore(); }
    }
    if (unavailable) reason = 'catalog-unavailable';
    if (!reason) return;
    if (reason === 'tool-returned') held.add(tool);
    logEvent({ kind: 'quarantine-call-block', server, tool, reason }, cwd);
    return rpcError(reason, {
      message: unavailable ? 'Persistent return state could not be verified.' : 'The current return record does not authorize this call.',
      action: 'Check the signed pins and return checkpoint. Run rugsnare returns list, review any hold and restart the proxy.',
    });
  }
  // A partial page can narrow the last complete view, never expand it.
  // Default mode keeps its pre-discovery checks. Holds require a first list.
  let matched = holdOnReturn ? new Map() : null;
  let pending;
  function invalidate() {
    begin();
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
    begin();
    abandon();
    seen.clear();
    absent.clear();
    // A client handshake is not an operator decision. Keep holds until exit.
  }

  function page(verdicts, cursor, next, descriptors, allowReview = true) {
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
    for (const [index, { tool, status }] of verdicts.entries()) {
      // HTTP comparison reports REMOVED relative to a page, not the full list.
      if (status === 'REMOVED') continue;
      const name = typeof tool === 'string' ? tool : tool.name;
      if (pending.names.has(name) || pending.names.size >= 10000) return invalidate();
      let matches = status === 'UNCHANGED';
      if (store && matches) {
        const live = typeof tool === 'string' ? descriptors?.[index] : tool;
        const pin = Object.hasOwn(serverPin.tools, name) && serverPin.tools[name];
        matches = Boolean(live && live.name === name && pin?.approved === true &&
          pin.hash === toolHash(live) && pin.outputHash === outputHash(live) &&
          annotationsEqual(pin.annotations, live.annotations) && !routeChanged(pin, live));
      }
      if (!matches) matched.delete(name);
      pending.names.set(name, matches);
    }
    if (next != null) return;
    const { names } = pending;
    matched = names;
    abandon();
    if (store && !unavailable) {
      try {
        const { rows, returning } = store.observe(names, allowReview);
        for (const row of rows) if (row.held) held.add(row.tool);
        for (const tool of returning) absent.add(tool);
      } catch { failedStore(); }
    }
    if (unavailable) {
      matched = new Map();
      return;
    }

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
      // A private refresh can deny. Only an explicit host listing can
      // provide review evidence for the operator's next decision.
      page(verdicts, undefined, undefined, undefined, false);
    } finally {
      pending = client;
      // The private answer can record a gap, but cannot undo a later
      // host-side denial while the host is still walking its pages.
      if (newerHostList) matched = hostMatches;
    }
  }
  return { page, snapshot, invalidate, check, newSession, begin, beforeDispatch,
    failed: holdOnReturn ? invalidate : abandon, held: name => held.has(name) };
}
