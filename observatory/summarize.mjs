// Merge eight normalized, disjoint parts. No network, child processes, or package code.
import { readFileSync, writeFileSync, appendFileSync, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { aggregate } from './history.mjs';
import { clientInfo } from './contract.mjs';

const N=100, PARTS=8;
import { IDS } from './roster.mjs';
function check(value) { if (!value) throw new Error('invalid input'); }
function read(path,limit,optional=false) {
  const stat=lstatSync(path,{throwIfNoEntry:false});
  if (!stat && optional) return null;
  check(stat?.isFile() && stat.size>0 && stat.size<=limit);
  const data=JSON.parse(readFileSync(path,'utf8'));
  check(data && typeof data==='object');
  return data;
}

function readParts() {
  check(lstatSync('parts').isDirectory());
  const files=readdirSync('parts').filter(name=>name.startsWith('part-'));
  check(files.length===PARTS);
  const rows=[];
  for(let i=0;i<PARTS;i++) {
    const part=read('parts/part-'+i+'.json',16*1024*1024);
    const ids=IDS.filter((_,index)=>index%PARTS===i);
    check(Array.isArray(part) && part.length===ids.length);
    const byId=new Map(part.map(r=>[r.id,r]));
    check(byId.size===ids.length && ids.every(k=>byId.has(k)));
    for(const k of ids) rows.push(byId.get(k));
  }
  const keyed=new Map(rows.map(r=>[r.id,r]));
  return IDS.map(id=>keyed.get(id));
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
function cell(value) {
  const text=String(value??'');
  return '"'+(/^[=+@-]/.test(text)?"'":'')+text.replaceAll('"','""')+'"';
}
function save(name,bytes) {
  writeFileSync('direct/'+name,bytes,{flag:'wx'});
}
function emit() {
  const rows=readParts();
  const day=process.env.RS_DAY || rows[0].at.slice(0,10);
  const prior=read('previous/latest.json',128*1024*1024,true);
  const result=aggregate(prior,rows,day);
  const entries=result.events.map((event,i)=>reportRow(event,result.members[event.id],rows[i]));
  const runOk=rows.filter(r=>r.status==='ok').length;
  const summary={day,...result.summary,runOk,runErrors:N-runOk,retry:day===prior?.day};
  const report={format:'rugsnare.direct-report/1',day,digest:result.digest,attemptClient:clientInfo,summary,rows:entries};
  const columns=Object.keys(entries[0]);
  const csv=[columns.join(','),...entries.map(r=>columns.map(k=>cell(r[k])).join(','))].join('\r\n')+'\r\n';
  if (!lstatSync('direct',{throwIfNoEntry:false})) mkdirSync('direct');
  check(lstatSync('direct').isDirectory() && readdirSync('direct').length===0);
  save('latest.json',JSON.stringify(result)+'\n');
  save('report.json',JSON.stringify(report)+'\n');
  save('report.csv',csv);
  if (!runOk) save('empty','No successful observations in this attempt.\n');
  // Only print normalized scalar fields after aggregate() has accepted every row.
  console.log('RS_SUMMARY '+JSON.stringify(summary));
  for (const r of entries) console.log('RS_ROW '+r.id+' '+JSON.stringify(r));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const s=summary;
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,[
      '### RugSnare · '+day+' UTC','',
      'Current attempt: '+s.runOk+' successful, '+s.runErrors+' failed. Daily coverage: '+s.ok+'/'+N+'.','',
      '| First | Comparable | Drift | Same size drift | Gaps | Profile changes | Annotations | Versions |',
      '|---:|---:|---:|---:|---:|---:|---:|---:|',
      '| '+[s.first,s.comparable,s.drift,s.sameSizeDrift,s.gaps,s.boundaries,s.annotationChanges,s.versionChanges].join(' | ')+' |','',
      'Failures retain the last successful reading. Only the first success per identity and UTC day is counted.',''
    ].join('\n'));
  }
}
try {
  emit();
} catch {
  // Untrusted data and parser diagnostics must never become workflow commands.
  console.error('RugSnare direct aggregation failed. Check the eight parts, UTC day, prior state and output paths.');
  process.exitCode=1;
}
