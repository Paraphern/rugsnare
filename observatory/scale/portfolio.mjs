// Merge two independent, same-UTC-day panels without changing either series.
// Keep the original panel's controls separate from the accepted observations.
// No control is borrowed from a different attempt, even for an unchanged release.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { IDS } from '../roster.mjs';
import { study } from '../study.mjs';
import { aggregate as direct } from '../history.mjs';
import { aggregate as expanded } from './history.mjs';

const check=x=>{if(!x) throw Error('Inconsistent portfolio input');};
const ratio=(x,n)=>n?x/n:null;
const stable=k=>k==='identical'||k==='auxiliary_only';
const compared=r=>r.kind==='same'||r.kind==='drift';
const paired=k=>stable(k)||k==='unstable_catalog';
const count=(rows,predicate)=>rows.filter(predicate).length;
const hash=/^[0-9a-f]{64}$/;
const time=(x,day)=>typeof x==='string' && x.slice(0,10)===day &&
  /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/.test(x);
function catalog(tools) {
  check(tools.length>0);
  const projection=tools.map(t=>[t.nameHash,t.descriptionHash,t.inputHash,t.outputHash]);
  projection.sort(([a],[b])=>a<b?-1:a>b?1:0);
  return createHash('sha256').update(JSON.stringify(projection)).digest('hex');
}
function controlStats(rows) {
  const counts={};
  for (const {kind} of rows) counts[kind]=(counts[kind]??0)+1;
  const n=count(rows,r=>stable(r.kind));
  const unstable=counts.unstable_catalog??0;
  return {total:rows.length,matched:n+unstable,stable:n,unstable,counts};
}
function verifyControl(c,r,day) {
  check(c.id===r.id && c.primaryAt===r.attemptAt && c.primaryStatus===r.attemptStatus &&
    time(c.controlAt,day) && ['ok','error'].includes(c.controlStatus));
  const a=c.primaryStatus==='ok', b=c.controlStatus==='ok';
  const size=n=>Number.isSafeInteger(n) && n>0 && n<=10000;
  check((a?size(c.primaryCount):c.primaryCount===null) && (b?size(c.controlCount):c.controlCount===null));
  const dt=Date.parse(c.controlAt)-Date.parse(c.primaryAt);
  check(dt>0 || (dt===0 && !a && !b));
  if (r.at===c.primaryAt) check(r.count===c.primaryCount);
  if (!a || !b) {
    check(c.kind===(!a ? b?'recovered':'both_failed' : 'lost_on_retry'));
    return;
  }
  if (c.kind==='different_setup') return;
  check(c.beforeCount===c.primaryCount && c.afterCount===c.controlCount &&
    Number.isInteger(c.added) && c.added>=0 && c.added<=c.afterCount &&
    Number.isInteger(c.removed) && c.removed>=0 && c.removed<=c.beforeCount &&
    c.beforeCount+c.added-c.removed===c.afterCount && Array.isArray(c.fieldsChanged));
  if(r.at===c.primaryAt) check(c.previousVersion===r.version);
  const fields=['descriptionHash','inputHash','outputHash','annotationsHash','toolHash'];
  const seen=new Set(), totals={};
  for(const t of c.fieldsChanged) {
    check(hash.test(t.nameHash) && !seen.has(t.nameHash) && Array.isArray(t.fields) &&
      t.fields.length>0 && new Set(t.fields).size===t.fields.length);
    seen.add(t.nameHash);
    for(const f of t.fields) {
      check(fields.includes(f));
      totals[f]=(totals[f]??0)+1;
    }
  }
  check(seen.size<=c.beforeCount-c.removed && fields.every(f=>(c[f]??0)===(totals[f]??0)) &&
    [c.previousVersion,c.currentVersion].every(v=>typeof v==='string' && v.length>0));
  const changed=c.added||c.removed||c.descriptionHash||c.inputHash||c.outputHash;
  check(c.kind===(c.previousVersion!==c.currentVersion
    ? changed?'release_catalog_change':'release_same_catalog'
    : changed?'unstable_catalog':seen.size?'auxiliary_only':'identical'));
}

function verifiedRows(report,state,controls=null) {
  const core=controls!==null;
  const {day,digest,events,members}=state;
  check(report.day===day && report.digest===digest && Array.isArray(report.rows) &&
    report.format===(core?'rugsnare.direct-report/1':'rugsnare.scale-report/1') &&
    report.rows.length===(core?100:900));
  // Replaying the accepted data is idempotent and exercises each panel's
  // own checksum, shape, roster, UTC timestamp and summary validations.
  const input=events.map(({id})=>members[id].error??members[id].last);
  check((core?direct:expanded)(state,input,day).digest===digest);
  for (const [k,v] of Object.entries(state.summary)) check(equal(report.summary[k],v));
  const cold=core ? controls.rows : report.rows.map(r=>r.control);
  const byId=new Map(cold.map(c=>[c.id,c]));
  check(byId.size===cold.length && cold.length===(core?98:900));
  const rows=events.map((e,i)=>{
    const r=report.rows[i], a=input[i];
    const c=byId.get(e.id);
    const hosted=core && (e.id==='A005'||e.id==='A006');
    const field=f=>compared(e)?count(e.updates,t=>t.fields.includes(f)):null;
    const modified=compared(e)?count(e.updates,t=>
      t.fields.some(f=>['description','input','output'].includes(f))):null;
    check((core?e.id===IDS[i]:r.control===c) && e.id===r.id && r.at===a.at && r.status===a.status &&
      r.reason===(a.reason??null) && r.version===(a.version??null) && r.protocol===(a.protocol??null) &&
      r.lastSuccess===(members[e.id].last?.at??null) && r.count===(a.tools?.length??null) &&
      r.kind===e.kind && r.before===e.before && r.gapDays===(e.gapDays??null) &&
      r.drift===(compared(e)?e.kind==='drift':null) && r.sameSize===(e.sameSize??null) &&
      r.versionChanged===(e.versionChanged??null) && r.differentFromOrigin===(e.differentFromOrigin??null) &&
      r.added===(e.added?.length??null) && r.removed===(e.removed?.length??null) && r.modified===modified &&
      r.description===field('description') && r.input===field('input') && r.output===field('output') &&
      r.annotations===field('annotations') && r.toolHash===field('tool') && time(r.attemptAt,day) &&
      (r.attemptStatus==='ok'?r.attemptReason===null:
        r.attemptStatus==='error' && typeof r.attemptReason==='string') &&
      (hosted ? !c : !!c));
    if(r.attemptAt===a.at) check(r.attemptStatus===a.status && r.attemptReason===r.reason);
    if(c) verifyControl(c,r,day);
    return {id:e.id,core,kind:e.kind,gapDays:r.gapDays,sameSize:r.sameSize,
      count:r.count,catalog:a.status==='ok'?catalog(a.tools):null,current:r.attemptStatus==='ok',
      carried:r.status==='ok' && r.at!==r.attemptAt,control:c,
      reproduced:c?.primaryAt===e.at && stable(c.kind)};
  });
  const runOk=count(rows,r=>r.current);
  check(report.summary.runOk===runOk && report.summary.runErrors===rows.length-runOk);
  if(core) {
    check(report.summary.day===day && typeof report.summary.retry==='boolean');
    const modes=[...new Set(cold.map(c=>c.mode))];
    const byMode=Object.fromEntries(modes.map(m=>[m,controlStats(cold.filter(c=>c.mode===m))]));
    check(equal(controls.summary,{day,digest,...controlStats(cold),byMode}));
  } else check(equal(report.summary.controls,controlStats(cold)) &&
    report.summary.tools===rows.reduce((n,r)=>n+(r.count??0),0));
  return rows;
}

function coreRows(core,day) {
  const {latest,report,controls,provenance}=core;
  check(latest.day===day && controls.format==='rugsnare.controls/1' &&
    Array.isArray(controls.rows) && controls.rows.length===98 &&
    Number.isSafeInteger(provenance.runId) && provenance.runId>0 &&
    typeof provenance.headSha==='string' && /^[a-f0-9]{40}$/.test(provenance.headSha));
  const rows=verifiedRows(report,latest,controls);
  const rebuilt=study(latest,report,controls);
  check(equal(core.study,rebuilt));
  const modes=new Map(rebuilt.rows.map(r=>[r.id,r.mode]));
  check(controls.rows.every(c=>modes.get(c.id)===c.mode));
  return rows;
}

function estimate(rows) {
  const n=rows.length, drift=count(rows,r=>r.kind==='drift');
  return {n,drift,rate:ratio(drift,n)};
}
function stats(rows) {
  const ok=rows.filter(r=>r.catalog!==null);
  const uniqueCatalogs=new Set(ok.map(r=>r.catalog)).size;
  const controls=controlStats(rows.map(r=>r.control).filter(Boolean));
  const pairs=rows.filter(compared);
  const adjacent=pairs.filter(r=>r.gapDays===0);
  const comparable=estimate(pairs), noGaps=estimate(adjacent);
  const noGapsStable=estimate(adjacent.filter(r=>r.reproduced));
  const differencePp=noGapsStable.n ? 100*(noGapsStable.rate-comparable.rate) : null;
  return {attempted:rows.length,ok:ok.length,errors:rows.length-ok.length,runOk:count(rows,r=>r.current),
    earlierAccepted:count(rows,r=>r.carried),tools:ok.reduce((n,r)=>n+r.count,0),
    coverage:ratio(ok.length,rows.length),uniqueCatalogs,uniqueShare:ratio(uniqueCatalogs,ok.length),
    duplicateProfiles:ok.length-uniqueCatalogs,first:count(rows,r=>r.kind==='first'),
    boundaries:count(rows,r=>r.kind==='boundary'),comparable:comparable.n,drift:comparable.drift,
    sameSizeDrift:count(pairs,r=>r.kind==='drift' && r.sameSize),
    gaps:comparable.n-noGaps.n,gapDrift:comparable.drift-noGaps.drift,
    controls:{...controls,stableShare:ratio(controls.stable,controls.matched),
      matchedAccepted:count(rows,r=>r.control && r.catalog && !r.carried && paired(r.control.kind))},
    sensitivity:{comparable,noGaps,noGapsStable,differencePp}};
}

export function portfolio(report900,state900,core=null) {
  const day=state900.day;
  const extra=verifiedRows(report900,state900);
  const original=core===null?null:coreRows(core,day);
  const all=original?[...original,...extra]:extra;
  const groups=new Map();
  for(const r of all) {
    if(r.catalog===null) continue;
    if(!groups.has(r.catalog)) groups.set(r.catalog,[]);
    groups.get(r.catalog).push(r);
  }
  const duplicates=[];
  for(const [catalog,rows] of groups) if(rows.length>1) {
    const ids=rows.map(r=>r.id).sort();
    const crossPanel=original ? rows.some(r=>r.core) && rows.some(r=>!r.core) : null;
    duplicates.push({catalog,ids,crossPanel});
  }
  return {format:'rugsnare.portfolio/1',day,target:1000,unavailable:original?0:100,
    core:original ? {...stats(original),digest:core.latest.digest,
      provenance:{runId:core.provenance.runId,headSha:core.provenance.headSha}} : null,
    expansion:{...stats(extra),digest:state900.digest},combined:original?stats(all):null,
    duplicates,crossPanelCatalogs:original?count(duplicates,d=>d.crossPanel):null};
}
