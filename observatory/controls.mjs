// Cold restarts measure repeatability of a local profile. Neither attempt in
// this calculation can modify the accepted daily state, even after a failure.
import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { aggregate } from './history.mjs';
import { compareAttempts } from './repeat.mjs';
import { IDS } from './roster.mjs';
import { mode } from './profiles.mjs';

const members=JSON.parse(readFileSync(new URL('./members.json',import.meta.url),'utf8'));
const hosted=m=>m.id==='A005'||m.id==='A006';
const local=members.filter(m=>!hosted(m));
function check(ok) { if(!ok) throw Error('Invalid control input'); }
function read(file,maxMB=16) {
  const stat=lstatSync(file);
  check(stat.isFile() && stat.size>0 && stat.size<=maxMB*1024*1024);
  return JSON.parse(readFileSync(file,'utf8'));
}
function batch(prefix,day) {
  const isControl=prefix==='control';
  check(readdirSync('parts').filter(p=>p.startsWith(prefix+'-')).length===8);
  const rows=[];
  for(let i=0;i<8;i++) {
    const expected=members.filter((m,j)=>j%8===i && (!isControl||!hosted(m)));
    const part=read('parts/'+prefix+'-'+i+'.json');
    check(Array.isArray(part) && part.length===expected.length);
    const byId=new Map(part.map(r=>[r.id,r]));
    check(byId.size===expected.length && expected.every(m=>byId.has(m.id)));
    for(const r of part) {
      if(r.status==='ok') check(Array.isArray(r.tools) && r.tools.length>0);
      rows.push(r);
    }
  }
  // history.aggregate enforces exactly 100 identities. The sentinels never
  // appear in controls.json, denominators, or stored daily observations.
  if(isControl) for(const {id} of members.filter(hosted))
    rows.push({id,status:'error',at:day+'T00:00:00Z',reason:'no_control'});
  return aggregate(null,rows,day).members;
}
function stats(rows) {
  const counts={};
  for(const {kind} of rows) counts[kind]=(counts[kind]??0)+1;
  // Same profile, protocol and release only. Auxiliary changes leave the
  // name/description/input/output projection unchanged.
  const stable=(counts.identical??0)+(counts.auxiliary_only??0);
  const unstable=counts.unstable_catalog??0;
  return {total:rows.length,matched:stable+unstable,stable,unstable,counts};
}
function main() {
  check(members.length===100 && local.length===98 && members.every((m,i)=>
    m.id===IDS[i] && (hosted(m)?m.kind==='https':['npm','pypi','go'].includes(m.kind))));
  check(lstatSync('parts').isDirectory() && lstatSync('direct').isDirectory());
  const report=read('direct/report.json',4);
  const {day,digest}=report;
  check(report.format==='rugsnare.direct-report/1' && typeof digest==='string' && /^[a-f0-9]{64}$/.test(digest));
  check(Array.isArray(report.rows) && report.rows.length===100);
  const primary=batch('part',day),control=batch('control',day);
  // Compare this run's attempts, never the successful observation carried over
  // by a same-day retry. Reject a report from another attempt or mixed parts.
  for(const [i,{id}] of members.entries()) {
    const r=report.rows[i], a=primary[id].last??primary[id].error;
    check(r.id===id && r.attemptAt===a.at && r.attemptStatus===a.status && r.attemptReason===(a.reason??null));
  }
  const rows=local.map(m=>{
    const {id}=m;
    const x=primary[id], y=control[id], a=x.last??x.error, b=y.last??y.error;
    const elapsed=Date.parse(b.at)-Date.parse(a.at);
    // When preparation fails there was no independent launch to time.
    check(elapsed>0 || (elapsed===0 && x.error && y.error));
    return {...compareAttempts(id,x,y),mode:mode(m),
      primaryStatus:a.status,primaryCount:a.tools?.length??null,primaryAt:a.at,
      controlStatus:b.status,controlCount:b.tools?.length??null,controlAt:b.at};
  });
  const byMode=Object.fromEntries([...new Set(rows.map(r=>r.mode))].sort().map(mode=>
    [mode,stats(rows.filter(r=>r.mode===mode))]));
  const summary={day,digest,...stats(rows),byMode};
  const current=m=>m.error??m.last;
  const attempts={day,digest,primary:members.map(m=>current(primary[m.id])),
    control:local.map(m=>current(control[m.id]))};
  writeFileSync('direct/attempts.json',JSON.stringify(attempts)+'\n',{flag:'wx'});
  const output={format:'rugsnare.controls/1',day,digest,summary,rows};
  writeFileSync('direct/controls.json',JSON.stringify(output)+'\n',{flag:'wx'});
  console.log('RS_CONTROLS '+JSON.stringify(summary));
}
try { main(); }
catch {
  // Keep data and parser diagnostics out of the workflow log.
  console.error('Control validation failed. Check report identity, shard membership and UTC ordering.');
  process.exitCode=1;
}
