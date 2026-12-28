import { toolHash, outputHash } from './hash.js';
import { routeChanged } from './tool-return.js';
import { annotationsEqual } from './pins.js';
import { schemaEquivalence } from './schema-equivalence.js';
import { prepareCatalog } from './presentation.js';

// Decide only whether a change affects OTHER tools. Returning false never
// grants the changed tool access. Its own strict checks remain in force.
function materialChange(pin, tool) {
  if (!pin?.approved || routeChanged(pin, tool) ||
      !annotationsEqual(pin.annotations, tool.annotations)) return true;
  // An initial output declaration does not revoke a previous constraint.
  if (pin.outputHash != null && pin.outputHash !== outputHash(tool) &&
      !schemaEquivalence(pin.outputSchema, tool.outputSchema)) return true;
  if (pin.hash === toolHash(tool)) return false;
  // A representation-only change must explain the entire hash difference.
  return !(schemaEquivalence(pin.inputSchema, tool.inputSchema) &&
    pin.hash === toolHash({ ...tool, inputSchema: pin.inputSchema }));
}

// The additional restriction is scoped to one proxy and upstream. It cannot
// clear individual denials, mutate signed pins or approve a changed tool.
export function catalogQuarantine(scope, serverPin, notify) {
  if (scope !== 'catalog') return null;
  const approved = new Set(Object.keys(serverPin.tools).filter(n => serverPin.tools[n].approved));
  let state = 'catalog-refreshing';
  let pending;
  function set(reason) {
    if (state !== reason) notify(reason);
    state = reason;
  }
  function invalidate() {
    pending = null;
    set('catalog-unavailable');
  }
  function page(tools, cursor, next) {
    if (cursor == null) pending = { names: new Set(), cursors: new Set(), changed: false };
    if (!pending || pending.next !== (cursor ?? undefined)) return invalidate();
    set('catalog-refreshing');
    if (next != null) {
      if (pending.cursors.has(next) || pending.cursors.size >= 99) return invalidate();
      pending.cursors.add(next);
    }
    pending.next = next;
    // Use the narrow presentation rules for *scope* even in strict mode.
    // The returned copy is never shown to the client or used for dispatch.
    const normalized = prepareCatalog(tools, serverPin, 'reviewed-text').tools;
    for (const t of normalized) {
      if (pending.names.has(t.name) || pending.names.size >= 10000) return invalidate();
      pending.names.add(t.name);
      if (!approved.has(t.name) || materialChange(serverPin.tools[t.name], t)) pending.changed = true;
    }
    if (next != null) return;
    const changed = pending.changed || pending.names.size !== approved.size;
    pending = null;
    set(changed ? 'catalog-changed' : null);
  }
  return {
    invalidate, page,
    reason: (issued, applied) => issued !== applied ? 'catalog-refreshing' : state,
  };
}
