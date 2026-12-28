// Join only this run's package listing and independent public release observations.
import {readFileSync,writeFileSync,mkdirSync,existsSync,appendFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {aggregate,report} from './history.mjs';
import {titleEvidence} from './titles.mjs';
import {research} from './research.mjs';
import {portfolio} from './portfolio.mjs';
import {roster,keyFor,profileFor,sha} from './collect.mjs';
import {classify} from '../study.mjs';
import {clientInfo} from '../contract.mjs';

const check=(x,msg)=>{if(!x) throw Error('Expansion: '+msg);};
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const valid=(s,re)=>typeof s==='string' && !/[\n\r]/.test(s) && re.test(s);
const hash=/^[a-f0-9]{64}$/;
export function bind(members,parts,metadata,day,enroll=false){
  const n=enroll?1200:900;
  const pairs=new Map(parts.map(p=>[p.primary.id,p]));
  const releases=new Map(metadata.map(r=>[r.id,r]));
  check(n===parts.length&&pairs.size===n&&metadata.length===n&&releases.size===n,'missing or duplicate samples');
  const rows=[], controls=[], releaseRows=[], shadows=[];
  for(const m of members){
    const p=pairs.get(m.sample), r=releases.get(m.sample);
    check(p&&p.key===keyFor(m)&&p.control?.id===m.sample,'launch identity');
    for(const a of [p.primary,p.control]){
      check(a.status==='error'||a.profile===profileFor(m),'execution profile');
      if(enroll)check(a.status==='ok','both listings required for enrolment');
    }
    check(r && valid(r.at,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) && r.at.startsWith(day) &&
      Number.isFinite(Date.parse(r.at)) && r.source===m.kind &&
      ((r.status==='ok'&&valid(r.version,/^[0-9][A-Za-z0-9.+_-]{0,127}$/)&&valid(r.fingerprint,hash)) ||
       (r.status==='error'&&r.reason==='metadata_unavailable')),'release metadata');
    shadows.push(valid(p.titleFreeV1,hash)?p.titleFreeV1:null);
    rows.push({...p.primary,id:m.id});
    controls.push({...p.control,id:m.id});
    releaseRows.push({id:m.id,source:r.source,at:r.at,status:r.status,
      version:r.version??null,fingerprint:r.fingerprint??null});
  }
  return {rows,controls,releaseRows,shadows};
}

const cols=['id','status','count','kind','gapDays','version','catalog','restart','diagnostic','release','fingerprint','sameSize','versionChanged','titleFreeV1'];
const compact=(r,state)=>{
  const t=state.members[r.id].last;
  const catalog=r.status==='ok'?sha(JSON.stringify(t.tools.map(a=>[a.nameHash,a.descriptionHash,a.inputHash,a.outputHash]))):null;
  return [r.id,r.status,r.count,r.kind,r.gapDays,r.version,catalog,r.control.kind,r.diagnostic,
    r.release.version,r.release.fingerprint,r.sameSize,r.versionChanged,r.titleFreeV1];
};
export function timeline(lines,previous,summary,state,rosterHash){
  let last=null;
  for(const item of lines){
    const {checksum,...body}=item;
    check(sha(JSON.stringify(body))===checksum && item.rosterHash===rosterHash &&
      item.format==='rugsnare.scale-series/1' && item.rows.length===900 && valid(item.digest,hash) &&
      (!last || (item.previousDigest===last.digest && item.day>last.day && item.parent===last.checksum)),'series chain');
    last=item;
  }
  check(previous ? last?.digest===previous.digest && last.day===previous.day : !last,'series tip');
  if (last?.day===state.day) lines=lines.slice(0,-1);
  const prior=lines.at(-1);
  const rows=summary.rows.map(r=>compact(r,state));
  const body={format:'rugsnare.scale-series/1',day:state.day,digest:state.digest,previousDigest:state.previousDigest,
    rosterHash,parent:prior?.checksum??null,columns:cols,summary:summary.summary,rows};
  return [...lines.slice(-179),{...body,checksum:sha(JSON.stringify(body))}];
}

export function enrich(summary,state,releaseRows,lines,shadows=[]) {
  const prior=lines.filter(x=>x.day<state.day).at(-1);
  const counts={}, releaseCounts={};
  for(const [i,r] of summary.rows.entries()){
    const rel=releaseRows[i];
    check(rel.id===r.id,'release order');
    r.diagnostic=classify(state.events[i],r.control);
    const current=lines.at(-1)?.day===state.day?lines.at(-1):null;
    const value=item=>item?{columns:item.columns,row:item.rows[i]}:null;
    r.titleDiagnostic=titleEvidence(r,value(prior),value(current),shadows[i]);
    const old=prior?.rows[i];
    if(old)check(old[0]===r.id,'previous order');
    const changed=rel.status==='ok' && old?.[10] ?
      (old[9]!==rel.version?'version_changed':old[10]!==rel.fingerprint?'distribution_changed':'same') :
      (rel.status==='error'?'missing':'first_or_gap');
    r.release={...rel,change:changed,versionMatch:rel.status==='ok' && r.status==='ok'?r.version===rel.version:null};
    counts[r.diagnostic]=(counts[r.diagnostic]??0)+1;
    releaseCounts[changed]=(releaseCounts[changed]??0)+1;
  }
  summary.diagnostics=counts;
  summary.distributions=releaseCounts;
  summary.versionMismatches=summary.rows.filter(r=>r.release.versionMatch===false).length;
}

export function coverage(rows){
  const fields=['id','packageKind','name','repo','stars','sector','at','status','reason','count','version','kind',
    'gapDays','sameSize','versionChanged','added','removed','modified','attemptStatus','restart','diagnostic','titleDiagnostic','releaseChange'];
  const quote=x=>x==null?'':'"'+String(x).replace(/^[=+@\-\t\r]/,"'$&").replaceAll('"','""')+'"';
  return [fields.join(','),...rows.map(r=>fields.map(k=>quote(k==='restart'?r.control.kind:
      k==='releaseChange'?r.release.change:r[k])).join(','))].join('\n')+'\n';
}

function main(){
  const members=roster(), enroll=process.argv[2]==='push',day=new Date().toISOString().slice(0,10);
  const path='previous/latest.json';
  const previous=existsSync(path)?read(path):null;
  check(!enroll || !previous,'already enrolled');
  const source=read(new URL('./enrollment.json',import.meta.url));
  check(previous || (enroll && source.day===day),'missing trusted baseline');
  const lines=previous?readFileSync('previous/series.jsonl','utf8').trimEnd().split('\n').map(l=>JSON.parse(l)):[];
  const parts=prefix=>Array.from({length:30},(_,i)=>read('parts/'+prefix+'-'+i+'.json')).flat();
  const {rows,controls,releaseRows,shadows}=bind(members,parts('batch'),parts('releases'),day,enroll);
  const state=aggregate(previous,rows,day);
  const summary=report(state,members,rows,controls);
  // Enrollment imports a different run. Its client cannot be inferred here.
  summary.attemptClient=enroll?null:clientInfo;
  enrich(summary,state,releaseRows,lines,shadows);
  const rosterHash=sha(JSON.stringify(members.map(m=>[m.id,m.sample,keyFor(m)])));
  const series=timeline(lines,previous,summary,state,rosterHash);
  let combined;
  if(existsSync('core/provenance.json')){
    try{
      const data=Object.fromEntries(['report','latest','controls','study','provenance'].map(k=>[k,read('core/'+k+'.json')]));
      if(data.report.day===day) combined=portfolio(summary,state,data);
    }catch{ console.warn('::warning::Core verification failed. Totals unavailable.'); }
  }
  if(!combined) combined=portfolio(summary,state,null);
  if(!combined.combined) console.warn('::warning::No verified direct-100 for this day.');
  mkdirSync('direct');
  const write=(name,body)=>writeFileSync(join('direct',name),body);
  for(const [name,data] of Object.entries({latest:state,report:summary,research:research(summary),portfolio:combined,attempts:{rows,controls},
      provenance:{day,rosterHash,runId:process.env.GITHUB_RUN_ID??null,commit:process.env.GITHUB_SHA??null,
      mode:enroll?'qualification':'daily',qualification:enroll?source.runId:null},releases:releaseRows}))
    write(name+'.json',JSON.stringify(data)+'\n');
  write('coverage.csv',coverage(summary.rows));
  const bytes=series.map(x=>JSON.stringify(x)+'\n').join('');
  check(Buffer.byteLength(bytes)<80*1024*1024 && Buffer.byteLength(JSON.stringify(state))<170*1024*1024,'state limits');
  write('series.jsonl',bytes);
  const s=summary.summary,t=combined.combined;
  const describe=q=>q.ok+'/'+q.attempted+' accepted, '+q.tools+' tool definitions, '+q.comparable+' comparable, '+
    q.drift+' changed, '+q.controls.stable+'/'+q.controls.matched+' stable restart pairs.';
  const note=['## RugSnare · '+day,'','Expansion — '+describe(s),'',
    t?'Full panel — '+describe(t)+' '+t.uniqueCatalogs+' distinct catalogs.':'Core unavailable. Combined coverage not calculated.','',
    'Cold restarts do not constitute elapsed daily intervals. Changes describe contracts only.',''].join('\n');
  console.log(note);
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,note);
  if(s.ok<900) console.warn('::warning::Expansion has incomplete daily coverage.');
  if(!s.ok) throw Error('No current observations');
}
if (process.argv[1]===fileURLToPath(import.meta.url)) main();
