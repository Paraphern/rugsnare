import { canonicalJson } from './hash.js';

// Offline simulation of independent comparison points. Events represent
// supplied operator decisions, never verified approvals or runtime grants.
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string' && x.length <= 2048 && !!x.trim();
const context = ['source','scope','profile','protocol'];
const fields = ['description','inputSchema','outputSchema'];
const actions = new Set(['activate','review','review_and_activate']);
function check(ok,message) {
  if (!ok) throw new TypeError(message);
}
function shape(object,allowed) {
  check(record(object) && Object.keys(object).every(k => allowed.includes(k)), 'Unexpected timeline field or record.');
}
function timestamp(at) {
  check(typeof at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(at),
    'Use UTC ISO timestamps with seconds or milliseconds.');
  const ms = Date.parse(at);
  check(Number.isFinite(ms) && new Date(ms).toISOString() === (at.includes('.') ? at : at.slice(0,-1)+'.000Z'),
    'Invalid timeline date.');
  return ms;
}
// Only bounded JSON data may enter the comparison. Reject sparse arrays,
// unsupported numbers, getters and non-JSON object state before projection.
function bounded(input) {
  let left = 500000, bytes = 16 * 1024 * 1024;
  function visit(x,d) {
    check(--left >= 0 && d <= 64 && bytes >= 0,'Timeline exceeds review limits.');
    if (typeof x === 'string') {
      bytes -= Buffer.byteLength(x);
      check(bytes >= 0,'Timeline exceeds text limit.');
      return;
    }
    if (x === null || typeof x === 'boolean' || (Number.isFinite(x) &&
        (!Number.isInteger(x) || Number.isSafeInteger(x)))) return;
    check(typeof x === 'object','Invalid timeline value.');
    const array = Array.isArray(x), proto = Object.getPrototypeOf(x);
    check(array ? proto === Array.prototype : proto === Object.prototype || proto === null,'Expected decoded JSON.');
    const keys = Reflect.ownKeys(x);
    if (array) check(keys.pop() === 'length' && keys.length === x.length,'Expected a dense timeline array.');
    check(keys.length <= left,'Timeline exceeds review limits.');
    for (const [i,k] of keys.entries()) {
      const field = Object.getOwnPropertyDescriptor(x,k);
      check(typeof k === 'string' && field.enumerable && Object.hasOwn(field,'value') && (!array || k === String(i)),
        'Invalid timeline JSON field.');
      bytes -= Buffer.byteLength(k);
      visit(field.value,d+1);
    }
  }
  visit(input,0);
}

function catalog(snapshot) {
  const tools = new Map();
  for (const t of snapshot.tools) {
    check(record(t) && text(t.name) && !tools.has(t.name) && record(t.inputSchema) &&
      (!Object.hasOwn(t,'description') || typeof t.description === 'string') &&
      (!Object.hasOwn(t,'outputSchema') || record(t.outputSchema)), 'Invalid or duplicate timeline descriptor.');
    const {name,description,inputSchema,outputSchema,...extras} = t;
    // Keep an exact projection in memory. Never emit text, paths or values.
    tools.set(name,{at:snapshot.at,description,inputSchema:canonicalJson(inputSchema),
      outputSchema:outputSchema === undefined ? null : canonicalJson(outputSchema),
      extras:canonicalJson(extras)});
  }
  return tools;
}
function compare(anchor,current) {
  if (!anchor) return {at:null,kind:'no_baseline',fields:[],metadataDifference:null};
  if (!current) return {at:anchor.at,kind:'removed',fields:[],metadataDifference:null};
  const delta = fields.filter(f => anchor[f] !== current[f]);
  const metadataDifference = anchor.extras !== current.extras;
  return {at:anchor.at,kind:delta.length ? 'modified' : metadataDifference ? 'metadataOnly' : 'same',
    fields:delta,metadataDifference};
}
function decisionsFor(step,current) {
  const decisions = new Map();
  if (!Object.hasOwn(step,'decisions')) return decisions;
  check(Array.isArray(step.decisions),'Expected simulated decision events.');
  for (const event of step.decisions) {
    shape(event,['action','tools','observedAt']);
    check(actions.has(event.action) && event.observedAt === step.snapshot.at &&
      Array.isArray(event.tools) && event.tools.length,'Invalid or stale simulated decision.');
    for (const name of event.tools) {
      check(current.has(name) && !decisions.has(name),'Missing or duplicate simulated decision target.');
      decisions.set(name,event.action);
    }
  }
  return decisions;
}

export function timelineReport(data) {
  bounded(data);
  shape(data,['mode','steps']);
  check(data.mode === 'descriptors' && Array.isArray(data.steps) && data.steps.length >= 1 && data.steps.length <= 512,
    'Provide 1 to 512 ordered descriptor snapshots.');
  const seen = new Map(), active = new Map(), reviewed = new Map(), steps = [];
  let previous = new Map(), first, time = -Infinity, observations = 0;
  for (const step of data.steps) {
    shape(step,['snapshot','decisions']);
    const s = step.snapshot;
    shape(s,[...context,'at','complete','extrasComplete','nextCursor','tools']);
    check(s.complete === true && s.extrasComplete === true && s.nextCursor == null && Array.isArray(s.tools),
      'Timeline requires complete descriptors and metadata without a cursor.');
    first ??= s;
    check(context.every(k => text(s[k]) && s[k] === first[k]),'Missing or changed timeline context.');
    const ms = timestamp(s.at);
    check(ms > time,'Timeline timestamps must increase.');
    time = ms;
    observations += s.tools.length;
    check(observations <= 10000,'Timeline exceeds 10000 descriptor observations.');
    const current = catalog(s);
    const decisions = decisionsFor(step,current);
    const rows = [];
    // Report disappearance once. A return compares against the last actual
    // descriptor, even after several complete empty catalogs.
    for (const name of [...new Set([...previous.keys(),...current.keys()])].sort()) {
      const tool = current.get(name);
      const lastSeen = compare(seen.get(name),tool);
      const event = !tool ? 'removed' : !seen.has(name) ? 'first_seen' : !previous.has(name) ? 'returned' :
        lastSeen.kind === 'same' ? 'repeat' : 'changed';
      const decision = decisions.get(name) ?? null;
      rows.push({name,event,lastSeen,active:compare(active.get(name),tool),
        lastReviewed:compare(reviewed.get(name),tool),decision});
      // Apply the declared decision only after recording what this step saw.
      if (tool) seen.set(name,tool);
      if (decision === 'activate' || decision === 'review_and_activate') active.set(name,tool);
      if (decision === 'review' || decision === 'review_and_activate') reviewed.set(name,tool);
    }
    steps.push({at:s.at,rows});
    previous = current;
  }
  return {format:'rugsnare.timeline/1',simulation:true,authorization:'not_evaluated',observations,tools:seen.size,steps};
}
