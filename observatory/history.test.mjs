import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregate } from './history.mjs';

const D='2026-12-27', N='2026-12-28', E='2026-12-29';
const hex=n=>String(n).padStart(64,'0');
const tool=(n,changes={})=>({nameHash:hex(n),toolHash:hex(2),descriptionHash:hex(3),
  inputHash:hex(4),outputHash:hex(5),annotationsHash:hex(6),...changes});
function rows(day=D, hour=10) {
  return Array.from({length:100},(_,i)=>({id:i===74?'R001':'A'+String(i+1).padStart(3,'0'),
    at:day+'T'+hour+':30:42.123Z',status:'ok',version:'1.0.0',protocol:'2025-06-18',
    profile:hex(0),tools:[tool(1),tool(2)]}));
}
function fail(r,reason='package_unavailable') {
  return {id:r.id,at:r.at,status:'error',reason};
}
const seed=aggregate(null,rows(),D);
function run(fn,prev=seed,d=N) {
  const r=rows(d);
  fn(r);
  return aggregate(prev,r,d);
}
test('first reading and complete daily identity set',()=>{
  assert.equal(seed.summary.attempted,100);
  assert.equal(seed.summary.ok,100);
  assert.equal(seed.summary.first,100);
  assert.equal(seed.summary.comparable,0);
  assert.equal(Object.keys(seed.members).length,100);
  assert.equal(seed.previousDigest,null);
  assert.equal(seed.events.at(-1).id,'A100');
});
test('reordering tools or rows has no effect',()=>{
  const reversed=run(r=>{r[0].tools.reverse();r.reverse()},null,D);
  assert.deepEqual(reversed,seed);
  const a=run(r=>r[0].tools.reverse());
  assert.equal(a.summary.comparable,100);
  assert.equal(a.summary.drift,0);
  assert.equal(a.previousDigest,seed.digest);
});
test('output-only change counts as equal-size drift even with unchanged toolHash',()=>{
  const {summary:s,events}=run(r=>{r[0].tools[0].outputHash=hex(45)});
  assert.equal(s.sameSizeDrift,1);
  assert.equal(s.toolHashChanges,0);
  assert.equal(s.fields.output,1);
  assert.deepEqual(events[0].updates,[{nameHash:hex(1),fields:['output']}]);
});
test('multiple fields on the same tool count once in modified',()=>{
  const a=run(r=>r[0].tools[0]=tool(1,{inputHash:hex(16),descriptionHash:hex(62),
    annotationsHash:hex(8),toolHash:hex(92)}));
  assert.equal(a.summary.modified,1);
  assert.equal(a.summary.annotationChanges,1);
  assert.equal(a.summary.drift,1);
  assert.deepEqual(a.summary.fields,{input:1,description:1,annotations:1,tool:1,output:0});
});
test('annotation, native hash and release changes do not become catalog drift',()=>{
  const a=run(r=>{
    r[0].tools[0].annotationsHash=hex(9);
    r[1].tools[0].toolHash=hex(10);
    r[2].version='1.0.1+build.3';
  });
  assert.equal(a.summary.drift,0);
  assert.equal(a.summary.modified,0);
  assert.equal(a.summary.annotationChanges,1);
  assert.equal(a.summary.toolHashChanges,1);
  assert.equal(a.summary.versionChanges,1);
});
test('balanced turnover counts as an addition and removal with equal size',()=>{
  const a=run(r=>r[1].tools[0]=tool(44));
  assert.equal(a.summary.drift,1);
  assert.equal(a.summary.modified,0);
  assert.equal(a.summary.sameSizeDrift,1);
  assert.deepEqual(a.events[1].added,[hex(44)]);
  assert.deepEqual(a.events[1].removed,[hex(1)]);
});
test('an explicitly collected empty catalog remains distinct from failure',()=>{
  const a=run(r=>r[0].tools=[]);
  assert.equal(a.summary.ok,100);
  assert.equal(a.summary.removed,2);
  assert.equal(a.summary.sameSizeDrift,0);
  assert.equal(a.summary.drift,1);
});
test('failure preserves the latest success, recovery marks a gap',()=>{
  const a=run(r=>r[0]=fail(r[0]));
  assert.equal(a.summary.errors,1);
  assert.equal(a.summary.reasons.package_unavailable,1);
  assert.equal(a.summary.comparable,99);
  assert.deepEqual(a.members.A001.last,seed.members.A001.last);
  const b=run(r=>r[0].tools.pop(),a,E);
  assert.equal(b.events[0].gapDays,1);
  assert.equal(b.summary.gaps,1);
  assert.equal(b.summary.gapDrift,1);
  assert.equal(b.members.A001.error,null);
});
test('a calendar gap never creates synthetic readings',()=>{
  const a=aggregate(seed,rows(E),E);
  assert.equal(a.summary.gaps,100);
  assert.equal(a.summary.comparable,100);
  assert.equal(a.events[0].gapDays,1);
});
test('failed seed cannot create drift when first successful',()=>{
  const a=run(r=>r[0]=fail(r[0]),null,D);
  assert.equal(a.members.A001.last,null);
  const b=run(r=>r[0].tools.pop(),a);
  assert.equal(b.summary.first,1);
  assert.equal(b.summary.drift,0);
});
test('origin comparison distinguishes persistence and return',()=>{
  const a=run(r=>r[0].tools.pop());
  const b=run(r=>r[0].tools.pop(),a,E);
  assert.equal(b.summary.drift,0);
  assert.equal(b.summary.againstOrigin,1);
  const c=aggregate(b,rows('2026-12-30'),'2026-12-30');
  assert.equal(c.summary.returns,1);
  assert.equal(c.summary.drift,1);
  assert.equal(c.summary.againstOrigin,0);
});
test('a profile or protocol change opens a separate segment',()=>{
  const a=run(r=>{
    r[0].profile=hex(23);r[0].tools.pop();
    r[1].protocol='2026-01-01';r[1].version='2';
  });
  assert.equal(a.summary.boundaries,2);
  assert.equal(a.summary.comparable,98);
  assert.equal(a.summary.drift,0);
  assert.equal(a.summary.versionChanges,0);
  assert.notEqual(a.members.A001.origin,seed.members.A001.origin);
});
test('same-day duplicate is idempotent and a worse retry cannot undo success',()=>{
  assert.deepEqual(aggregate(seed,rows(),D),seed);
  const retry=rows(D,11).map(r=>fail(r));
  assert.deepEqual(aggregate(seed,retry,D),seed);
  const newer=rows(D,12);
  newer[1].tools.pop();
  assert.deepEqual(aggregate(seed,newer,D),seed);
});
test('same-day retry repairs failures only and retains previous day digest',()=>{
  const a=run(r=>{r[0]=fail(r[0]);r[1].tools.pop()});
  const retry=rows(N,11);
  retry[0].tools[0].inputHash=hex(881);
  const b=aggregate(a,retry,N);
  assert.equal(b.summary.errors,0);
  assert.equal(b.summary.drift,2);
  assert.equal(b.summary.attempted,100);
  assert.equal(b.summary.comparable,100);
  assert.equal(b.previousDigest,seed.digest);
  assert.deepEqual(b.events[1],a.events[1]);
  assert.equal(a.summary.errors,1);
  b.members.A002.last.tools.pop();
  assert.equal(a.members.A002.last.tools.length,1);
});
test('invalid batches, duplicate names, unsafe fields and timestamps fail closed',()=>{
  for(const mutate of [
    r=>r.pop(),r=>r[1].id='A001',r=>r[0].id='A101',r=>r[1].tools.push(tool(2)),
    r=>r[0].profile='bad',r=>r[0].tools[0].outputHash='A'.repeat(64),
    r=>r[0].at='2026-12-28T13:03:00+01:00',r=>r[0].at='2026-12-27T13:03:00Z',
    r=>r[0].at='2026-12-28T24:00:00Z',r=>r[0].version='raw line\n',
    r=>r[0].raw='untrusted',r=>r[0].tools[0].description='untrusted',
    r=>r[0]=fail(r[0],'invalid response')
  ]) assert.throws(()=>run(mutate));
  assert.throws(()=>aggregate(null,rows('2026-02-29'),'2026-02-29'));
  assert.throws(()=>aggregate(seed,rows('2026-12-25'),'2026-12-25'),/regression/);
  assert.throws(()=>run(r=>r[0].tools.pop(),seed,D),/conflicting/);
});
test('state survives JSON and key reordering, rejects tampering or archive state',()=>{
  const a=JSON.parse(JSON.stringify(seed));
  const b=Object.fromEntries(Object.entries(a).reverse());
  assert.deepEqual(aggregate(b,rows(N),N),aggregate(seed,rows(N),N));
  a.events[0].kind='error';
  assert.throws(()=>aggregate(a,rows(N),N),/checksum/);
  assert.throws(()=>aggregate({...seed,format:'rugsnare.watch\/1'},rows(N),N),/format/);
});
test('all-error day with an unusual valid reason serializes without prototype pollution',()=>{
  const bad=aggregate(seed,rows(N).map(r=>fail(r,'__proto__')),N);
  assert.equal(bad.summary.reasons.__proto__,100);
  assert.equal(bad.summary.errors,100);
  const next=aggregate(JSON.parse(JSON.stringify(bad)),rows(E),E);
  assert.equal(next.summary.gaps,100);
});
