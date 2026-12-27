import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { members } from '../contract.mjs';
import { mode } from '../profiles.mjs';
import { study } from '../study.mjs';
import { aggregate as direct } from '../history.mjs';
import { aggregate, report } from './history.mjs';
import { portfolio } from './portfolio.mjs';

const day='2026-12-27';
const hex=n=>String(n).padStart(64,'0');
const tool=n=>({nameHash:hex(n),descriptionHash:hex(2),inputHash:hex(3),outputHash:hex(4),
  annotationsHash:hex(5),toolHash:hex(6)});
const row=(id,n,d=day)=>({id,at:d+'T10:00:00Z',status:'ok',profile:hex(n),
  protocol:'2025-06-18',version:'1.0',tools:[tool(n)]});
const failure=({id,at})=>({id,at,status:'error',reason:'timeout'});
const roster=Array.from({length:900},(_,i)=>({id:'B'+String(i+1).padStart(3,'0'),
  kind:'npm',name:'pkg-'+i,repo:'test/repo-'+i,stars:i,sector:'data'}));
function attempts(n,d=day) {
  return roster.map(({id},i)=>i<n?row(id,i+101,d):failure(row(id,0,d)));
}
const retry=(rows,h=11)=>structuredClone(rows).map(r=>({...r,at:day+'T'+h+':00:00Z'}));

function original() {
  const inputs=members.map((m,i)=>row(m.id,i+1));
  const latest=direct(null,inputs,day);
  const {digest}=latest;
  const rows=inputs.map(r=>({id:r.id,at:r.at,kind:'first',status:'ok',reason:null,attemptAt:r.at,
    attemptStatus:'ok',attemptReason:null,lastSuccess:r.at,count:1,protocol:r.protocol,version:r.version,
    before:null,gapDays:0,sameSize:null,drift:null,versionChanged:null,differentFromOrigin:null,
    added:null,removed:null,modified:null,description:null,input:null,output:null,annotations:null,toolHash:null}));
  const report={format:'rugsnare.direct-report/1',day,digest,
    summary:{...latest.summary,day,runOk:100,runErrors:0,retry:false},rows};
  const cold=members.filter(m=>m.kind!=='https').map(m=>({id:m.id,mode:mode(m),kind:'identical',
    primaryAt:day+'T10:00:00Z',primaryStatus:'ok',primaryCount:1,
    controlAt:day+'T10:01:00Z',controlStatus:'ok',controlCount:1,
    previousVersion:'1.0',currentVersion:'1.0',beforeCount:1,afterCount:1,added:0,removed:0,fieldsChanged:[]}));
  const identical=n=>({total:n,matched:n,stable:n,unstable:0,counts:{identical:n}});
  const byMode=Object.fromEntries([...new Set(cold.map(c=>c.mode))].map(k=>
    [k,identical(cold.filter(c=>c.mode===k).length)]));
  const controls={format:'rugsnare.controls/1',day,digest,rows:cold,summary:{day,digest,...identical(98),byMode}};
  return {latest,report,controls,study:study(latest,report,controls),
    provenance:{runId:123,headSha:'a'.repeat(40)}};
}

const core=original();
const primary=attempts(3);
primary[0].tools=[tool(1)];
primary[1].tools=[{...tool(1),annotationsHash:hex(20),toolHash:hex(456)}];
primary[2].tools=[{...tool(1),outputHash:hex(10)}];
const state=aggregate(null,primary,day);
const expansion=report(state,roster,primary,retry(primary));

test('same-day portfolio exposes distinct catalogs, duplicate profiles and separate denominators',()=>{
  const p=portfolio(expansion,state,core);
  assert.equal(p.target,1000);
  assert.equal(p.unavailable,0);
  assert.equal(p.combined.attempted,1000);
  assert.equal(p.combined.ok,103);
  assert.equal(p.combined.coverage,103/1000);
  assert.equal(p.combined.uniqueCatalogs,101);
  assert.equal(p.combined.uniqueShare,101/103);
  assert.equal(p.expansion.uniqueCatalogs,2);
  assert.equal(p.core.uniqueCatalogs,100);
  assert.equal(p.combined.duplicateProfiles,2);
  assert.equal(p.crossPanelCatalogs,1);
  const catalog=createHash('sha256').update(JSON.stringify([[1,2,3,4].map(hex)])).digest('hex');
  assert.deepEqual(p.duplicates,[{catalog,ids:['A001','B001','B002'],crossPanel:true}]);
  assert.equal(p.combined.controls.total,998);
  assert.equal(p.combined.controls.matched,101);
  assert.equal(p.combined.controls.stableShare,1);
  assert.equal(p.combined.sensitivity.comparable.rate,null);
  assert.equal(p.combined.sensitivity.differencePp,null);
});

test('missing panel stays unavailable and unknown shares remain null',()=>{
  const p=portfolio(expansion,state,null);
  assert.equal(p.unavailable,100);
  assert.equal(p.core,null);
  assert.equal(p.combined,null);
  assert.equal(p.crossPanelCatalogs,null);
  assert.equal(p.duplicates[0].crossPanel,null);
  assert.equal(p.expansion.attempted,900);
  const errors=attempts(0);
  const empty=aggregate(null,errors,day);
  const missing=portfolio(report(empty,roster,errors,errors),empty,null);
  assert.equal(missing.expansion.controls.stableShare,null);
  assert.equal(missing.expansion.uniqueShare,null);
  assert.deepEqual(missing.duplicates,[]);
});

test('daily comparison restricts sensitivity to adjacent days with a stable restart of the accepted primary',()=>{
  const first=aggregate(null,attempts(6,'2026-12-25'),'2026-12-25');
  const second=aggregate(first,attempts(5,'2026-12-26'),'2026-12-26');
  const current=attempts(6);
  for(const i of [0,2,4,5]) current[i].tools[0].outputHash=hex(50);
  const prior=structuredClone(current);
  prior[4]=failure(prior[4]);
  const accepted=aggregate(second,prior,day);
  // The retry of an accepted success must not validate the earlier catalog.
  // The retry of an error provides the accepted success and its control.
  current[2].at=day+'T10:15:00Z';
  current[4].at=day+'T10:30:00Z';
  const after=aggregate(accepted,current,day);
  const controls=retry(current);
  controls[0].tools[0].descriptionHash=hex(20);
  controls[1].tools[0].annotationsHash=hex(99);
  const p=portfolio(report(after,roster,current,controls),after,core);
  const s=p.combined.sensitivity;
  assert.deepEqual(s.comparable,{n:6,drift:4,rate:4/6});
  assert.deepEqual(s.noGaps,{n:5,drift:3,rate:3/5});
  assert.deepEqual(s.noGapsStable,{n:3,drift:1,rate:1/3});
  assert.equal(s.differencePp,100*(1/3-4/6));
  assert.equal(p.expansion.controls.stable,5);
  assert.equal(p.expansion.controls.matchedAccepted,5);
  assert.equal(p.expansion.gapDrift,1);
});

test('reject cross-day, altered roster, wrong controls, broken checksums and inconsistent study',()=>{
  for (const edit of [c=>c.latest.day='2026-12-26', c=>c.latest.members.A001.last.version='3',
    c=>c.report.digest=hex(1), c=>c.report.rows[0].id='R001', c=>c.report.rows[1].count=99,
    c=>c.report.rows[0].output=1, c=>c.controls.rows.pop(), c=>c.controls.rows[0].controlAt=day+'T09:00:00Z',
    c=>c.controls.rows[0].kind='unstable_catalog', c=>c.controls.summary.stable=3,
    c=>c.study.totals.comparable=100, c=>c.study.day='2026-12-26', c=>c.provenance.runId=0]) {
    const bad=structuredClone(core);
    edit(bad);
    assert.throws(()=>portfolio(expansion,state,bad));
  }
  assert.throws(()=>portfolio({...expansion,day:'2026-12-26'},state,core));
  assert.throws(()=>portfolio(expansion,{...state,digest:hex(1)},core));
});
