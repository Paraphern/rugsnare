// Fixed panel, public metadata only. One accepted observation per member per UTC day.
// Store each accepted result by day. This state holds the latest successful rows
// and the current day's comparisons, not all previous tool definitions.
import { createHash } from 'node:crypto';
import { compareAttempts } from '../repeat.mjs';

// Keep this state separate from the direct/1 panel and its A075 migration.
// The daily definitions follow ../history.mjs. Expansion requires nonempty
// catalogs for both launches, as in ../controls.mjs.
const FORMAT = 'rugsnare.scale/1';
const IDS=Array.from({length:900},(_,i)=>'B'+String(i+1).padStart(3,'0'));
const HASH = /^[a-f0-9]{64}$/;
const TOOL_KEYS = ['nameHash','toolHash','descriptionHash','inputHash','outputHash','annotationsHash'];
const CATALOG = ['description','input','output'];
const FIELDS = [...CATALOG,'annotations','tool'];
const OK = ['id','at','status','version','profile','protocol','tools'];
const ERROR = ['id','at','status','reason'];
const DAY_MS = 86400000;

function requireThat(value, code) {
  if (!value) throw new Error('Invalid expansion observation: ' + code);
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
  requireThat(Array.isArray(x.tools) && x.tools.length>0 && x.tools.length<=10000,'tools');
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
    return {member:{last:structuredClone(last),origin,error:row}, event:{id,at,before,kind:'error',reason:row.reason}};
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

function batch(rows,day) {
  requireThat(Array.isArray(rows) && rows.length===IDS.length,'batch size');
  const raw=new Map(rows.map(r=>[r?.id,r]));
  return new Map(IDS.map(id=>[id,normalize(raw.get(id),id,day)]));
}

// Reject inconsistent event structure even if a writer has recalculated the digest.
function verifyEvent(e,m,day) {
  const keys=['id','at','before','kind'];
  if (m.error) {
    exact(e,[...keys,'reason']);
    requireThat(e.before===(m.last?.at??null),'error baseline');
    return;
  }
  keys.push('gapDays');
  if (e.before!==null) {
    const priorDay=e.before.slice(0,10);
    validDay(priorDay);
    stamp(e.before,priorDay);
    requireThat(priorDay<day && e.gapDays===deltaDays(priorDay,day)-1,'event interval');
  }
  const key=catalog(m.last);
  if(e.kind==='first' || e.kind==='boundary') {
    exact(e,keys);
    requireThat(key===m.origin && (e.kind==='first' ? e.before===null && e.gapDays===0 :
      e.before!==null),'event baseline');
    return;
  }
  exact(e,[...keys,'sameSize','versionChanged','differentFromOrigin','added','removed','updates']);
  requireThat(e.before!==null && typeof e.versionChanged==='boolean' &&
    e.differentFromOrigin===(key!==m.origin) && Array.isArray(e.added) && Array.isArray(e.removed)
    && Array.isArray(e.updates) && e.sameSize===(e.added.length===e.removed.length),'comparison');
  const previousCount=m.last.tools.length-e.added.length+e.removed.length;
  requireThat(previousCount>0 && previousCount<=10000,'comparison size');
  const names=new Set(m.last.tools.map(t=>t.nameHash));
  const sorted=a=>a.every((x,i)=>matches(x,HASH) && (!i||a[i-1]<x));
  requireThat(sorted(e.added) && sorted(e.removed) && sorted(e.updates.map(u=>u.nameHash)) &&
    e.removed.every(n=>!names.has(n)) && e.added.every(n=>names.delete(n)),'name changes');
  for(const u of e.updates) {
    exact(u,['nameHash','fields']);
    requireThat(names.has(u.nameHash) && Array.isArray(u.fields) && u.fields.length>0 &&
      u.fields.every((f,i)=>FIELDS.includes(f) && (!i||FIELDS.indexOf(f)>FIELDS.indexOf(u.fields[i-1]))),
      'field changes');
  }
  const changed=e.added.length || e.removed.length || e.updates.some(u=>u.fields.some(f=>CATALOG.includes(f)));
  requireThat(e.kind===(changed?'drift':'same'),'drift kind');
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
  exact(state.members,IDS);
  requireThat(Array.isArray(state.events) && state.events.length===IDS.length,'event count');
  for(const [i,id] of IDS.entries()) {
    const m=state.members[id], e=state.events[i];
    exact(m,['last','error','origin']);
    requireThat(e.id===id && (m.last || m.error),'prior identity');
    if(m.last!==null) {
      const observed=m.last.at.slice(0,10);
      validDay(observed);
      normalize(m.last,id,observed);
      requireThat(m.last.tools.every((t,j)=>!j || m.last.tools[j-1].nameHash<t.nameHash),
        'prior tool order');
      requireThat(m.last.status==='ok' && matches(m.origin,HASH) &&
        (m.error ? observed<state.day : observed===state.day),'last success');
    } else requireThat(m.origin===null,'empty origin');
    if(m.error!==null) {
      normalize(m.error,id,state.day);
      requireThat(m.error.status==='error' && e.kind==='error' && e.reason===m.error.reason,'prior error');
    } else requireThat(e.kind!=='error','prior status');
    requireThat((m.error || m.last).at===e.at,'prior timestamp');
    verifyEvent(e,m,state.day);
  }
  requireThat(hash(state.summary)===hash(summarize(state.events)),'prior totals');
}

// Retry rule: keep the first accepted success of a day. An error may be
// replaced by a later attempt. A second attempt is not a new daily interval.
export function aggregate(previous,rows,day) {
  validDay(day);
  if (previous!==null) verify(previous,day);
  const sameDay=previous?.day===day;
  const byId=batch(rows,day);
  const members={}, events=[];
  for (const [i,id] of IDS.entries()) {
    const row=byId.get(id);
    const prior=previous?.members[id];
    if (sameDay && prior) {
      const accepted=prior.error || prior.last;
      const diff=Date.parse(row.at)-Date.parse(accepted.at);
      if (diff===0) requireThat(hash(row)===hash(accepted),'conflicting timestamp');
      if (!prior.error || diff<=0) {
        members[id]=structuredClone(prior);
        events.push(structuredClone(previous.events[i]));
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
  return {...result,digest:hash(result)};
}

function reportRow(event,member,attempt) {
  const {id,at,kind,before}=event;
  const {last,error}=member;
  const compared=kind==='drift'||kind==='same';
  const fields=f=>compared?event.updates.filter(u=>u.fields.includes(f)).length:null;
  return {id,status:error?'error':'ok',reason:error?.reason??null,at,
    attemptStatus:attempt.status,attemptReason:attempt.reason??null,attemptAt:attempt.at,
    lastSuccess:last?.at??null,version:error?null:last.version,protocol:error?null:last.protocol,
    count:error?null:last.tools.length,kind,before,gapDays:event.gapDays??null,
    drift:compared?kind==='drift':null,sameSize:event.sameSize??null,
    versionChanged:event.versionChanged??null,differentFromOrigin:event.differentFromOrigin??null,
    added:event.added?.length??null,removed:event.removed?.length??null,
    modified:compared?event.updates.filter(u=>u.fields.some(f=>['description','input','output'].includes(f))).length:null,
    description:fields('description'),input:fields('input'),output:fields('output'),
    annotations:fields('annotations'),toolHash:fields('tool')};
}

function coldRestart(a,b) {
  const err=x=>x.status==='error';
  const elapsed=Date.parse(b.at)-Date.parse(a.at);
  requireThat(elapsed>0 || (elapsed===0 && err(a) && err(b)),'control order');
  const attempt=x=>err(x)?{last:null,error:x}:{last:x,error:null};
  return {...compareAttempts(a.id,attempt(a),attempt(b)),
    primaryStatus:a.status,primaryCount:a.tools?.length??null,primaryAt:a.at,
    primaryVersion:a.version??null,primaryReason:a.reason??null,
    controlStatus:b.status,controlCount:b.tools?.length??null,controlAt:b.at,
    controlVersion:b.version??null,controlReason:b.reason??null};
}

function stats(rows,events) {
  let runOk=0,tools=0;
  const counts={};
  for(const r of rows) {
    if(r.attemptStatus==='ok') runOk++;
    tools+=r.count??0;
    const k=r.control.kind;
    counts[k]=(counts[k]??0)+1;
  }
  const stable=(counts.identical??0)+(counts.auxiliary_only??0);
  const unstable=counts.unstable_catalog??0;
  return {...summarize(events),runOk,runErrors:rows.length-runOk,tools,
    controls:{total:rows.length,matched:stable+unstable,stable,unstable,counts}};
}

// Controls compare two attempts from this run only. A successful control can
// never fill a missing daily observation. A previous same-day success can make
// the accepted coverage higher than this run's coverage.
export function report(state,roster,rows,controls) {
  const {day,digest,events,members}=state;
  verify(state,day);
  const primary=batch(rows,day), restart=batch(controls,day);
  requireThat(Array.isArray(roster) && roster.length===IDS.length,'roster size');
  const info=new Map(roster.map(m=>[m.id,m]));
  const entries=events.map(event=>{
    const {id}=event;
    const {name,repo,stars,kind,sector}=info.get(id)??{};
    requireThat([name,repo,sector,kind].every(x=>typeof x==='string' && x.trim()) &&
      (stars===null || (Number.isSafeInteger(stars) && stars>=0)),'roster entry');
    const member=members[id], accepted=member.error??member.last, a=primary.get(id);
    const diff=Date.parse(a.at)-Date.parse(accepted.at);
    requireThat(diff===0 ? hash(a)===hash(accepted) : diff<0 || !member.error,'attempt mismatch');
    return {...reportRow(event,member,a),name,repo,stars,sector,packageKind:kind,
      control:coldRestart(a,restart.get(id))};
  });
  const grouped=new Map();
  entries.forEach((entry,i)=>{
    if(!grouped.has(entry.sector)) grouped.set(entry.sector,{rows:[],events:[]});
    const group=grouped.get(entry.sector);
    group.rows.push(entry);
    group.events.push(events[i]);
  });
  const bySector=Object.fromEntries([...grouped.keys()].sort().map(k=>{
    const group=grouped.get(k);
    return [k,stats(group.rows,group.events)];
  }));
  return {format:'rugsnare.scale-report/1',day,digest,summary:stats(entries,events),rows:entries,bySector};
}
