import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregate, report } from './history.mjs';
import { aggregate as direct } from '../history.mjs';
import { IDS as directIds } from '../roster.mjs';

const day='2026-12-27', next='2026-12-28', later='2026-12-29';
const hex=n=>String(n).padStart(64,'0');
const tool=n=>({nameHash:hex(n),descriptionHash:hex(2),inputHash:hex(3),
  outputHash:hex(4),annotationsHash:hex(5),toolHash:hex(6)});
const roster=Array.from({length:900},(_,i)=>({
  id:'B'+String(i+1).padStart(3,'0'),kind:'npm',name:'pkg-'+i,bin:'start',args:[],
  repo:'test/repo-'+i,stars:i,sector:i%3===0?'data':'dev'
}));
const rows=(d=day,h=10)=>roster.map(({id})=>({id,status:'ok',at:d+'T'+h+':01:00.123Z',
  protocol:'2025-06-18',profile:hex(1),version:'1.0.0',tools:[tool(1),tool(2)]}));
const error=({id,at})=>({id,at,status:'error',reason:'timeout'});
const seed=aggregate(null,rows(),day);

test('one distinct fixed roster, deterministic tool and member order',()=>{
  assert.equal(seed.format,'rugsnare.scale/1');
  assert.equal(seed.events.at(-1).id,'B900');
  assert.equal(seed.summary.attempted,900);
  assert.equal(seed.summary.first,900);
  assert.equal(seed.summary.comparable,0);
  const a=rows();
  a[0].tools.reverse();
  assert.equal(aggregate(null,a.reverse(),day).digest,seed.digest);
  for(const change of [r=>r.pop(),r=>r.push(r[0]),r=>r[0]=r[1],r=>r[0].id='A001',
    r=>r[0].id='B901',r=>r[0].tools=[],r=>r[0].tools[0]=r[0].tools[1],
    r=>r[0].tools[0].descriptionHash='x',r=>r[0].raw='text',r=>r[0].status='unknown',
    r=>r[0].at=next+'T00:00:00Z',r=>r[0]={...error(r[0]),reason:'raw error'}]) {
    const bad=rows();
    change(bad);
    assert.throws(()=>aggregate(null,bad,day));
  }
});

test('release, annotation and native hash changes stay separate from catalog drift',()=>{
  const a=rows(next);
  a[0].tools[0]=tool(7);
  Object.assign(a[1].tools[0],{descriptionHash:hex(7),inputHash:hex(8)});
  a[2].tools[1].outputHash=hex(9);
  a[3].tools[0].annotationsHash=hex(7);
  a[4].tools[1].toolHash=hex(9);
  a[5].version='1.0.1';
  a[6].profile=hex(2);
  a[7].protocol='2026-01-01';
  const state=aggregate(seed,a,next);
  const s=state.summary;
  assert.equal(state.previousDigest,seed.digest);
  assert.equal(s.comparable,898);
  assert.equal(s.boundaries,2);
  assert.equal(s.drift,3);
  assert.equal(s.sameSizeDrift,3);
  assert.equal(s.againstOrigin,3);
  assert.equal(s.added,1);
  assert.equal(s.removed,1);
  assert.equal(s.modified,2);
  assert.equal(s.versionChanges,1);
  assert.equal(s.annotationChanges,1);
  assert.equal(s.toolHashChanges,1);
  assert.deepEqual(s.fields,{description:1,input:1,output:1,annotations:1,tool:1});
  assert.equal(aggregate(state,rows(later),later).summary.returns,3);
});

test('failures preserve accepted history, and recovery compares over gaps',()=>{
  const a=rows(next);
  a[0]=error(a[0]);
  const b=aggregate(seed,a,next);
  assert.equal(b.summary.errors,1);
  assert.equal(b.summary.reasons.timeout,1);
  assert.deepEqual(b.members.B001.last,seed.members.B001.last);
  assert.notEqual(b.members.B001.last,seed.members.B001.last);
  const c=rows(later);
  c[0].tools.pop();
  c[0].version='2';
  const d=aggregate(b,c,later);
  assert.equal(d.summary.comparable,900);
  assert.equal(d.events[0].gapDays,1);
  assert.equal(d.summary.gaps,1);
  assert.equal(d.summary.gapDrift,1);
  assert.equal(d.summary.versionChanges,1);
});

test('same-day first success wins, only later errors can recover, controls never fill a gap',()=>{
  const primary=rows();
  primary[0]=error(primary[0]);
  const initial=aggregate(null,primary,day);
  const first=report(initial,roster,primary,rows(day,11));
  assert.equal(first.rows[0].control.kind,'recovered');
  assert.equal(first.rows[0].status,'error');
  assert.equal(first.summary.ok,899);
  const retry=rows(day,12), controls=rows(day,13);
  retry[1]=error(retry[1]);
  retry[2].tools.pop();
  const accepted=aggregate(initial,retry,day);
  assert.equal(accepted.previousDigest,null);
  assert.equal(accepted.summary.first,900);
  assert.equal(accepted.summary.comparable,0);
  assert.equal(accepted.members.B003.last.tools.length,2);
  const r=report(accepted,roster,retry,controls);
  assert.equal(r.summary.ok,900);
  assert.equal(r.summary.runOk,899);
  assert.equal(r.rows[1].status,'ok');
  assert.equal(r.rows[1].attemptStatus,'error');
  assert.equal(r.rows[1].control.kind,'recovered');
  assert.equal(r.rows[2].count,2);
  assert.equal(r.rows[2].control.primaryCount,1);
  assert.equal(r.rows[2].control.kind,'unstable_catalog');
  assert.equal(aggregate(accepted,retry,day).digest,accepted.digest);
  const conflict=rows();
  conflict[2].version='2';
  assert.throws(()=>aggregate(accepted,conflict,day),/conflicting timestamp/);
  assert.throws(()=>report(initial,roster,retry,controls),/attempt mismatch/);
});

test('control denominators are same profile, protocol and release only, sorted by sector',()=>{
  const primary=rows(), controls=rows(day,11);
  controls[0].version='2';
  controls[1].profile=hex(9);
  controls[2].tools.pop();
  controls[3].tools[0].annotationsHash=hex(7);
  controls[4]=error(controls[4]);
  primary[5]=error(primary[5]);
  controls[5]=error(primary[5]);
  const state=aggregate(null,primary,day);
  const r=report(state,[...roster].reverse(),primary.reverse(),controls.reverse());
  assert.equal(r.digest,state.digest);
  assert.equal(r.summary.tools,1798);
  assert.deepEqual(r.summary.controls,{total:900,matched:896,stable:895,unstable:1,
    counts:{release_same_catalog:1,different_setup:1,unstable_catalog:1,auxiliary_only:1,
      lost_on_retry:1,both_failed:1,identical:894}});
  assert.equal(r.bySector.data.attempted,300);
  assert.equal(r.bySector.dev.errors,1);
  assert.equal(r.bySector.dev.controls.unstable,1);
  assert.equal(r.rows[0].id,'B001');
  assert.equal(r.rows[0].repo,'test/repo-0');
});

test('reject bad checksums, regressions, malformed and non-independent controls',()=>{
  const corrupted=structuredClone(seed);
  corrupted.members.B007.last.version='3';
  assert.throws(()=>aggregate(corrupted,rows(next),next),/checksum/);
  assert.throws(()=>aggregate(seed,rows(),'2026-12-26'),/regression/);
  const primary=rows();
  for(const edit of [r=>r.pop(),r=>r[5]=r[4],r=>r[0].at=primary[0].at,
    r=>r[0].tools=[],r=>r[0].tools[0].outputHash='bad',r=>r[0].raw='unexpected']) {
    const controls=rows(day,11);
    edit(controls);
    assert.throws(()=>report(seed,roster,primary,controls));
  }
  primary[2].version='2';
  assert.throws(()=>report(seed,roster,primary,rows(day,11)),/attempt mismatch/);
});

test('the first hundred synthetic expansion events agree with direct-100 across UTC days',()=>{
  let original=null, expanded=null;
  for(const d of [day,next,later]) {
    const attempts=rows(d);
    if(d===next) {
      attempts[0]=error(attempts[0]);
      attempts[1].tools.pop();
      attempts[2].tools[0].inputHash=hex(7);
      attempts[3].tools[0].annotationsHash=hex(8);
      attempts[4].protocol='other';
      attempts[5].profile=hex(9);
      attempts[74].version='1.0.1';
    }
    const subset=directIds.map((id,i)=>({...attempts[i],id}));
    original=direct(original,subset,d);
    expanded=aggregate(expanded,attempts,d);
    assert.deepEqual(original.events,directIds.map((id,i)=>({...expanded.events[i],id})));
  }
});
