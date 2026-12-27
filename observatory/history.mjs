// Fixed panel, public metadata only. One accepted observation per member per UTC day.
// Store each accepted result by day. This state holds the latest successful rows
// and the current day's comparisons, not all previous tool definitions.
import { createHash } from 'node:crypto';

const FORMAT = 'rugsnare.direct/1';
import { IDS, originalIDs, beforeTransition } from './roster.mjs';
const HASH = /^[a-f0-9]{64}$/;
const TOOL_KEYS = ['nameHash','toolHash','descriptionHash','inputHash','outputHash','annotationsHash'];
const CATALOG = ['description','input','output'];
const FIELDS = [...CATALOG,'annotations','tool'];
const OK = ['id','at','status','version','profile','protocol','tools'];
const ERROR = ['id','at','status','reason'];
const DAY_MS = 86400000;

function requireThat(value, code) {
  if (!value) throw new Error('Invalid direct observation: ' + code);
}
function exact(obj, keys) {
  requireThat(obj && Object.getPrototypeOf(obj) === Object.prototype &&
    Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k)), 'shape');
}
function matches(x, pattern) { return typeof x === 'string' && pattern.test(x); }
function validDay(day) {
  requireThat(matches(day,/^\d{4}-\d\d-\d\d$/) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0,10) === day, 'UTC day');
}
function stamp(t, day) {
  requireThat(matches(t,/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/)
    && t.slice(0,10) === day && Number.isFinite(Date.parse(t)), 'UTC timestamp');
}
function deltaDays(a, b) { return (Date.parse(b) - Date.parse(a)) / DAY_MS; }
function canonical(_, x) {
  if (x && typeof x === 'object' && !Array.isArray(x))
    return Object.fromEntries(Object.keys(x).sort().map(k => [k,x[k]]));
  return x;
}
function hash(x) {
  return createHash('sha256').update(JSON.stringify(x,canonical)).digest('hex');
}
function normalize(x, id, day) {
  requireThat(x && x.id===id && (x.status==='ok' || x.status==='error'), 'identity or status');
  exact(x,x.status==='ok' ? OK : ERROR);
  stamp(x.at,day);
  if (x.status==='error') {
    requireThat(matches(x.reason,/^[a-z0-9_]{1,48}$/),'error code');
    return {...x};
  }
  requireThat(matches(x.version,/^[A-Za-z0-9_.+:-]{1,128}$/) &&
    matches(x.protocol,/^[A-Za-z0-9_.+:-]{1,64}$/) && matches(x.profile,HASH),'profile');
  requireThat(Array.isArray(x.tools) && x.tools.length<=10000,'tools');
  const seen=new Set(), tools=[];
  for (const t of x.tools) {
    exact(t,TOOL_KEYS);
    requireThat(TOOL_KEYS.every(k => matches(t[k],HASH)) && !seen.has(t.nameHash),'tool hash or duplicate');
    seen.add(t.nameHash);
    tools.push({...t});
  }
  tools.sort((a,b)=>a.nameHash<b.nameHash ? -1 : 1);
  return {...x,tools};
}

// Use the four-field projection for drift. Report the native RugSnare hash and
// annotation comparisons independently. Only compare fields on matched names.
function catalog(row) {
  return hash(row.tools.map(t => [t.nameHash, ...CATALOG.map(k=>t[k+'Hash'])]));
}
function compare(left, right) {
  const prior=new Map(left.tools.map(t=>[t.nameHash,t]));
  const added=[], updates=[];
  for (const t of right.tools) {
    const old=prior.get(t.nameHash);
    if (!old) { added.push(t.nameHash); continue; }
    prior.delete(t.nameHash);
    const fields=FIELDS.filter(f=>old[f+'Hash']!==t[f+'Hash']);
    if (fields.length) updates.push({nameHash:t.nameHash,fields});
  }
  return {added,removed:[...prior.keys()],updates};
}
function observe(prior, row, day) {
  const {id,at}=row;
  const last=prior?.last ?? null;
  const before=last?.at ?? null;
  const origin=prior?.origin ?? null;
  if (row.status==='error') {
    return {member:{last,origin,error:row}, event:{id,at,before,kind:'error',reason:row.reason}};
  }
  const differentSetup=last && (last.protocol!==row.protocol || last.profile!==row.profile);
  const gapDays=before ? deltaDays(before.slice(0,10),day)-1 : 0;
  const key=catalog(row);
  const member={last:row,error:null,origin:(!last || differentSetup) ? key : origin};
  if (!last || differentSetup)
    return {member,event:{id,at,before,kind:last?'boundary':'first',gapDays}};
  const diff=compare(last,row);
  const drift=key!==catalog(last);
  return {member,event:{id,at,before,kind:drift?'drift':'same',gapDays,
    sameSize:last.tools.length===row.tools.length,
    versionChanged:last.version!==row.version, differentFromOrigin:key!==origin, ...diff}};
}

function summarize(events) {
  const reasons=new Map();
  const s={attempted:events.length,ok:0,errors:0,first:0,boundaries:0,comparable:0,
    drift:0,sameSizeDrift:0,gaps:0,gapDrift:0,versionChanges:0,annotationChanges:0,
    toolHashChanges:0,added:0,removed:0,modified:0,againstOrigin:0,returns:0,
    fields:Object.fromEntries(FIELDS.map(f=>[f,0]))};
  for (const e of events) {
    if (e.kind==='error') {
      s.errors++;
      reasons.set(e.reason,(reasons.get(e.reason) || 0)+1);
      continue;
    }
    s.ok++;
    if (e.kind==='first') { s.first++; continue; }
    if (e.kind==='boundary') { s.boundaries++; continue; }
    requireThat(e.kind==='drift'||e.kind==='same','comparison kind');
    s.comparable++;
    if (e.gapDays) s.gaps++;
    if (e.versionChanged) s.versionChanges++;
    if (e.differentFromOrigin) s.againstOrigin++;
    if (e.kind==='drift') {
      s.drift++;
      if (e.gapDays) s.gapDrift++;
      if (e.sameSize) s.sameSizeDrift++;
      if (!e.differentFromOrigin) s.returns++;
    }
    s.added+=e.added.length;
    s.removed+=e.removed.length;
    if (e.updates.some(u=>u.fields.includes('annotations'))) s.annotationChanges++;
    if (e.updates.some(u=>u.fields.includes('tool'))) s.toolHashChanges++;
    for (const u of e.updates) {
      if (u.fields.some(f=>CATALOG.includes(f))) s.modified++;
      for (const f of u.fields) s.fields[f]++;
    }
  }
  return {...s,reasons:Object.fromEntries(reasons)};
}

// SHA-256 catches accidental changes after serialization. The storage layer
// must provide provenance and write isolation. This is not a signature.
function verify(state, day) {
  exact(state,['format','day','previousDigest','members','events','summary','digest']);
  requireThat(state.format===FORMAT && (state.previousDigest===null ||
    matches(state.previousDigest,HASH)), 'state format');
  validDay(state.day);
  requireThat(day>=state.day, 'day regression');
  const {digest,...body}=state;
  requireThat(matches(digest,HASH) && hash(body)===digest,'prior checksum');
  const priorIDs=beforeTransition(digest)?originalIDs:IDS;
  exact(state.members,priorIDs);
  requireThat(Array.isArray(state.events) && state.events.length===IDS.length,'event count');
  for(const [i,id] of priorIDs.entries()) {
    const m=state.members[id], e=state.events[i];
    exact(m,['last','error','origin']);
    requireThat(e.id===id && (m.last || m.error),'prior identity');
    if(m.last!==null) {
      const observed=m.last.at.slice(0,10);
      validDay(observed);
      normalize(m.last,id,observed);
      requireThat(m.last.status==='ok' && matches(m.origin,HASH) &&
        (m.error ? observed<state.day : observed===state.day),'last success');
    } else requireThat(m.origin===null,'empty origin');
    if(m.error!==null) {
      normalize(m.error,id,state.day);
      requireThat(m.error.status==='error' && e.kind==='error' && e.reason===m.error.reason,'prior error');
    } else requireThat(e.kind!=='error','prior status');
    requireThat((m.error || m.last).at===e.at,'prior timestamp');
  }
  requireThat(hash(state.summary)===hash(summarize(state.events)),'prior totals');
}

// Retry rule: keep the first accepted success of a day. An error may be
// replaced by a later attempt. A second attempt is not a new daily interval.
export function aggregate(previous,rows,day) {
  validDay(day);
  requireThat(Array.isArray(rows) && rows.length===IDS.length,'batch size');
  if (previous!==null) verify(previous,day);
  const sameDay=previous?.day===day;
  const byId=new Map(rows.map(r=>[r?.id,r]));
  const members={}, events=[];
  for (const [i,id] of IDS.entries()) {
    const row=normalize(byId.get(id),id,day);
    const prior=previous?.members[id];
    if (sameDay && prior) {
      const accepted=prior.error || prior.last;
      const diff=Date.parse(row.at)-Date.parse(accepted.at);
      if (diff===0) requireThat(hash(row)===hash(accepted),'conflicting timestamp');
      if (!prior.error || diff<=0) {
        members[id]=prior;
        events.push(previous.events[i]);
        continue;
      }
    }
    const result=observe(prior,row,day);
    members[id]=result.member;
    events.push(result.event);
  }
  const result={format:FORMAT,day,
    previousDigest:sameDay ? previous.previousDigest : previous?.digest ?? null,
    members,events,summary:summarize(events)};
  return structuredClone({...result,digest:hash(result)});
}


