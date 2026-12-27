// Retain one row per UTC day for at most 365 days. Metadata never substitutes for
// an MCP reading. Parts contain only normalized release identifiers and digests.
import { readFileSync, writeFileSync, appendFileSync, lstatSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { IDS, beforeTransition, transitionSeries } from './roster.mjs';
import { mode } from './profiles.mjs';
import { aggregate } from './history.mjs';

const roster=JSON.parse(readFileSync(new URL('./members.json',import.meta.url),'utf8'));
const format='rugsnare.series/1';
const hex=/^[0-9a-f]{64}$/;
const version=/^[A-Za-z0-9_.+:-]{1,128}$/;
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const match=(v,re)=>typeof v==='string' && re.test(v);
const hosted=m=>m.id==='A005'||m.id==='A006';
function check(ok) { if (!ok) throw Error('Invalid direct series'); }
function exact(o,keys) {
  check(o && Object.getPrototypeOf(o)===Object.prototype &&
    Object.keys(o).length===keys.length && keys.every(k=>Object.hasOwn(o,k)));
}
function date(s) {
  check(match(s,/^\d{4}-\d\d-\d\d$/) && new Date(s).toISOString().slice(0,10)===s);
}
function timestamp(t,day) {
  check(match(t,/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/)
    && t.slice(0,10)===day && Number.isFinite(Date.parse(t)));
}
function load(path,mb,optional=false) {
  const stat=lstatSync(path,{throwIfNoEntry:false});
  if (!stat && optional) return null;
  check(stat?.isFile() && stat.size>0 && stat.size<=mb*1024*1024);
  return readFileSync(path,'utf8');
}
function release(r,m,day) {
  check(!hosted(m) && r.source===m.kind && r.id===m.id);
  timestamp(r.at,day);
  const fields=['id','at','status','source'];
  if (r.status==='ok') {
    exact(r,[...fields,'version','fingerprint']);
    check(match(r.version,/^[0-9][A-Za-z0-9.+_-]{0,127}$/) && match(r.fingerprint,hex));
  } else {
    exact(r,[...fields,'reason']);
    check(r.status==='error' && r.reason==='metadata_unavailable');
  }
  return r;
}
function readParts(day) {
  check(lstatSync('parts').isDirectory() &&
    readdirSync('parts').filter(f=>f.startsWith('releases-')).length===8);
  const records=new Map();
  for(let i=0;i<8;i++) {
    const expected=roster.filter((m,j)=>j%8===i && !hosted(m));
    const batch=JSON.parse(load('parts/releases-'+i+'.json',1));
    check(Array.isArray(batch) && batch.length===expected.length);
    const part=new Map(batch.map(r=>[r.id,r]));
    check(part.size===expected.length);
    for(const m of expected) records.set(m.id,release(part.get(m.id),m,day));
  }
  check(records.size===98);
  return records;
}

function stateRows(s,report) {
  // Reuse the fixed-panel checksum, row and timestamp checks including retries.
  const inputs=roster.map(m=>s.members[m.id].error || s.members[m.id].last);
  check(aggregate(s,inputs,s.day).digest===s.digest);
  if(report)check(report.day===s.day && report.digest===s.digest && report.rows.length===100 &&
    report.format==='rugsnare.direct-report/1');
  return roster.map((m,i)=>{
    const r=inputs[i], e=s.events[i], ok=r.status==='ok';
    const compared=['same','drift'].includes(e.kind);
    const count=ok?r.tools.length:null;
    const field=k=>compared?e.updates.filter(t=>t.fields.includes(k)).length:null;
    if(report) {
      const t=report.rows[i];
      check(t.id===r.id && t.status===r.status && t.at===r.at && t.count===count &&
        t.kind===e.kind && t.reason===(r.reason??null) && t.version===(r.version??null));
    }
    return {id:r.id,at:r.at,status:r.status,reason:r.reason??null,version:r.version??null,count,
      profile:r.profile??null,protocol:r.protocol??null,
      catalog:ok?sha(r.tools.map(t=>[t.nameHash,t.descriptionHash,t.inputHash,t.outputHash])):null,
      toolSet:ok?sha(r.tools.map(t=>[t.nameHash,t.toolHash])):null,
      annotations:ok?sha(r.tools.map(t=>[t.nameHash,t.annotationsHash])):null,
      kind:e.kind,before:e.before,gapDays:e.gapDays??null,
      drift:compared?e.kind==='drift':null,sameSize:e.sameSize??null,
      versionChanged:e.versionChanged??null,differentFromOrigin:e.differentFromOrigin??null,
      added:e.added?.length??null,removed:e.removed?.length??null,
      descriptionChanges:field('description'),inputChanges:field('input'),
      outputChanges:field('output'),annotationChanges:field('annotations'),toolChanges:field('tool')};
  });
}
function line(state,rows) {
  const body={format,day:state.day,digest:state.digest,previousDigest:state.previousDigest,rows};
  return {...body,checksum:sha(body)};
}
export function appendDay(entries,entry) {
  const prev=entries.at(-1);
  check(!prev || (prev.day<entry.day && prev.digest===entry.previousDigest));
  return [...entries.slice(-364),entry];
}
const comparisonFields=['added','removed','descriptionChanges','inputChanges','outputChanges',
  'annotationChanges','toolChanges'];
const flags=['drift','sameSize','versionChanged','differentFromOrigin'];
const rowFields=['id','at','status','reason','version','count','profile','protocol','catalog',
  'toolSet','annotations','kind','before','gapDays',...flags,...comparisonFields,'release'];
function validateRow(r,m,day) {
  exact(r,rowFields);
  check(r.id===m.id && ['ok','error'].includes(r.status));
  timestamp(r.at,day);
  if (r.before!==null) {
    const before=r.before.slice(0,10);
    date(before);
    timestamp(r.before,before);
    check(before<day);
  }
  const compared=['same','drift'].includes(r.kind);
  if (r.status==='ok') {
    check(r.reason===null && (compared || ['first','boundary'].includes(r.kind)) &&
      ((r.kind==='first')===(r.before===null)) &&
      r.gapDays===(r.before?(Date.parse(day)-Date.parse(r.before.slice(0,10)))/86400000-1:0) &&
      match(r.version,version) && match(r.protocol,/^[A-Za-z0-9_.+:-]{1,64}$/) &&
      [r.profile,r.catalog,r.toolSet,r.annotations].every(x=>match(x,hex)) &&
      Number.isInteger(r.count) && r.count>=0 && r.count<=10000);
  } else check(r.kind==='error' && match(r.reason,/^[a-z0-9_]{1,48}$/) &&
    [r.count,r.version,r.profile,r.protocol,r.catalog,r.toolSet,r.annotations,r.gapDays].every(x=>x===null));
  check(flags.every(k=>compared?typeof r[k]==='boolean':r[k]===null));
  check(r.drift===(compared?r.kind==='drift':null));
  check(comparisonFields.every(k=>compared?Number.isInteger(r[k]) && r[k]>=0 && r[k]<=10000:r[k]===null));
  if(r.release!==null)release(r.release,m,day);
}
function readSeries() {
  const data=load('previous/series.jsonl',64,true);
  if(data===null)return [];
  const lines=data.trimEnd().split('\n');
  check(lines.length>0 && lines.length<=365);
  let prev=null;
  return lines.map(text=>{
    const item=JSON.parse(text);
    const {checksum,...body}=item;
    exact(body,['format','day','digest','previousDigest','rows']);
    check(sha(body)===checksum && body.format===format && match(body.digest,hex) &&
      (body.previousDigest===null||match(body.previousDigest,hex)));
    date(item.day);
    check(!prev || (prev.day<item.day && prev.digest===item.previousDigest));
    check(Array.isArray(item.rows) && item.rows.length===100);
    const old=beforeTransition(item.digest);
    if(old)check(checksum===transitionSeries);
    item.rows.forEach((r,i)=>validateRow(r,old&&i===74?{id:'A075',kind:'npm'}:roster[i],item.day));
    prev=item;
    return item;
  });
}
function sourceFields(m,row,last) {
  const r=row.release, ok=r?.status==='ok';
  const comparable=ok && last!==undefined;
  const mismatch=ok && row.status==='ok' ? r.version!==row.version : null;
  return {source:m.kind,releaseStatus:r?.status??(hosted(m)?'not_applicable':'not_collected'),
    releaseReason:r?.reason??null,releaseAt:r?.at??null,releaseVersion:r?.version??null,
    releaseFingerprint:r?.fingerprint??null,versionMismatch:mismatch,
    releaseBefore:last?.at??null,previousReleaseVersion:last?.version??null,
    releaseGapDays:comparable?(Date.parse(r.at.slice(0,10))-Date.parse(last.at.slice(0,10)))/86400000-1:null,
    releaseVersionChanged:comparable?r.version!==last.version:null,
    releaseChanged:comparable?r.fingerprint!==last.fingerprint:null};
}
function cell(v) {
  const text=String(v??'');
  return '"'+(/^[=+@-]/.test(text)?"'":'')+text.replaceAll('"','""')+'"';
}
function main() {
  check(roster.length===100 && roster.every((m,i)=>m.id===IDS[i] &&
    (hosted(m)?m.kind==='https':['npm','pypi','go'].includes(m.kind))));
  const state=JSON.parse(load('direct/latest.json',128));
  const report=JSON.parse(load('direct/report.json',4));
  const rows=stateRows(state,report);
  const parts=readParts(state.day);
  const series=readSeries();
  const priorText=load('previous/latest.json',128,true);
  if(priorText!==null) {
    const prior=JSON.parse(priorText);
    if(series.length)check(series.at(-1).digest===prior.digest && series.at(-1).day===prior.day);
    else series.push(line(prior,stateRows(prior).map(x=>({...x,release:null}))));
  }
  const retry=series.at(-1)?.day===state.day?series.pop():null;
  if (retry) check(retry.previousDigest===state.previousDigest);
  const last=new Map();
  for(const entry of series)for(const r of entry.rows)
    if(r.release?.status==='ok')last.set(r.id,r.release);
  const statuses=[],errors=new Map();
  const coverage=rows.map((r,i)=>{
    const m=roster[i],prior=retry?.rows.find(x=>x.id===r.id),old=prior?.release;
    const incoming=parts.get(r.id)??null;
    if(prior?.status==='ok')check(r.status==='ok' && r.at===prior.at && r.catalog===prior.catalog);
    r.release=old && (old.status==='ok'||Date.parse(old.at)>Date.parse(incoming.at)) ? old : incoming;
    validateRow(r,m,state.day);
    const metadata=sourceFields(m,r,last.get(m.id));
    if(r.reason)errors.set(r.reason,(errors.get(r.reason)??0)+1);
    statuses.push(metadata);
    const {release,...data}=r;
    return {day:state.day,id:r.id,name:m.name,mode:mode(m),...data,...metadata};
  });
  const retained=appendDay(series,line(state,rows));
  const count=fn=>coverage.filter(fn).length;
  const info={day:state.day,days:retained.length,attempted:100,
    directOk:count(x=>x.status==='ok'),releaseOk:count(x=>x.releaseStatus==='ok'),
    releaseErrors:count(x=>x.releaseStatus==='error'),notApplicable:2,
    both:count(x=>x.status==='ok'&&x.releaseStatus==='ok'),
    metadataOnly:count(x=>x.status==='error'&&x.releaseStatus==='ok'),
    neither:count(x=>x.status==='error'&&x.releaseStatus!=='ok'),
    mismatches:count(x=>x.versionMismatch),releaseChanges:count(x=>x.releaseChanged),
    versionChanges:count(x=>x.releaseVersionChanged),errors:Object.fromEntries(errors)};
  const json=retained.map(x=>JSON.stringify(x)).join('\n')+'\n';
  check(Buffer.byteLength(json)<=64*1024*1024);
  const columns=Object.keys(coverage[0]);
  const csv=[columns.join(','),...coverage.map(x=>columns.map(k=>cell(x[k])).join(','))].join('\r\n')+'\r\n';
  writeFileSync('direct/coverage.csv',csv,{flag:'wx'});
  writeFileSync('direct/series.jsonl',json,{flag:'wx'});
  console.log('RS_COVERAGE '+JSON.stringify(info));
  statuses.forEach((s,i)=>console.log('RS_RELEASE '+roster[i].id+' '+JSON.stringify(s)));
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,[
    '### Primary release metadata · '+state.day+' UTC','',
    'Accepted MCP catalogs: '+info.directOk+'/100. Release metadata: '+info.releaseOk+'/98.',
    'Metadata only: '+info.metadataOnly+'. Neither reading: '+info.neither+'. Version mismatches: '+info.mismatches+'.',
    'Release fingerprint changes: '+info.releaseChanges+'. Stored days: '+info.days+'.','',
    'Direct errors: '+([...errors].map(([k,n])=>'`'+k+'` × '+n).join(', ')||'none')+'.',
    'Metadata errors: '+info.releaseErrors+' (`metadata_unavailable`). Release metadata does not establish a tool catalog.',''
  ].join('\n'));
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  try { main(); } catch { console.error('Direct series validation failed. Check releases, dates and prior history.'); process.exitCode=1; }
}
