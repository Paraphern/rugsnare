import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineReport } from '../src/timeline.js';

const tool = (version,name='read') => ({name,inputSchema:{type:'object'},description:'private-'+version});
const at = i => new Date(Date.UTC(2026,0,i+1)).toISOString();
const step = (i,tools,actions=[]) => ({snapshot:{
  source:'local',scope:'user',profile:'a',protocol:'mcp',complete:true,extrasComplete:true,at:at(i),tools},
  decisions:actions.map(([action,...names])=>({observedAt:at(i),action,tools:names}))});
const timeline = (...steps) => ({mode:'descriptors',steps});
const one = () => timeline(step(0,[tool('A')],[['review_and_activate','read']]));
const row = (result,index,name='read') => result.steps[index].rows.find(r=>r.name===name);

test('A to B to C and repeat preserve separate last-seen, active and human anchors', () => {
  const a=tool('A'), b=tool('B'), c={...b,outputSchema:{type:'string'}};
  const data = timeline(step(0,[a],[['review_and_activate','read']]),step(1,[b],[['activate','read']]),
    step(2,[c]),step(3,[c],[['review','read']]),step(4,[c]));
  const before = structuredClone(data);
  const r = timelineReport(data);
  assert.deepEqual(data,before);
  assert.deepEqual(r,timelineReport(data));
  assert.equal(row(r,0).event,'first_seen');
  assert.equal(row(r,0).active.kind,'no_baseline');
  assert.equal(row(r,1).active.at,at(0));
  assert.equal(row(r,2).lastSeen.at,at(1));
  assert.deepEqual(row(r,2).active.fields,['outputSchema']);
  assert.deepEqual(row(r,2).lastReviewed.fields,['description','outputSchema']);
  assert.equal(row(r,3).event,'repeat');
  assert.equal(row(r,3).lastSeen.kind,'same');
  assert.equal(row(r,3).lastReviewed.at,at(0));
  assert.equal(row(r,4).lastReviewed.at,at(3));
  assert.equal(row(r,4).lastReviewed.kind,'same');
  assert.equal(row(r,4).active.at,at(1));
  assert.equal(r.simulation,true);
  assert.equal(r.authorization,'not_evaluated');
  assert.doesNotMatch(JSON.stringify(r),/private|local|user/);
});
test('partial operator decisions never alter neighboring tools or imply first-use approval', () => {
  const tools = [tool('A','write'),tool('A')];
  const r = timelineReport(timeline(step(0,tools,[['review','read'],['activate','write']]),step(1,[...tools].reverse())));
  assert.equal(row(r,1).lastReviewed.kind,'same');
  assert.equal(row(r,1).active.kind,'no_baseline');
  assert.equal(row(r,1,'write').lastReviewed.kind,'no_baseline');
  assert.equal(row(r,1,'write').active.kind,'same');
  assert.equal(r.tools,2);
  assert.equal(r.observations,4);
  assert.deepEqual(r.steps[0].rows.map(x=>x.name),['read','write']);
});
test('complete empty catalogs mark removal once and return to the last observed definition', () => {
  const r = timelineReport(timeline(one().steps[0],step(1,[]),step(2,[]),step(3,[tool('A')]),step(4,[]),step(5,[tool('B')])));
  assert.equal(row(r,1).event,'removed');
  assert.equal(row(r,1).active.kind,'removed');
  assert.deepEqual(r.steps[2].rows,[]);
  assert.equal(row(r,3).event,'returned');
  assert.equal(row(r,3).lastSeen.kind,'same');
  assert.equal(row(r,5).event,'returned');
  assert.equal(row(r,5).lastSeen.at,at(3));
  assert.equal(row(r,5).lastSeen.kind,'modified');
  assert.equal(row(r,5).lastReviewed.at,at(0));
  assert.equal(row(r,5).active.at,at(0));
});
test('unknown descriptor extensions are counted as metadata only and never disclosed', () => {
  const a = {...tool('A','__proto__'),privateExtension:{secret:1}};
  const b = {...a,privateExtension:{secret:2}};
  const r = timelineReport(timeline(step(0,[a]),step(1,[b])));
  const x = row(r,1,'__proto__');
  assert.equal(x.lastSeen.kind,'metadataOnly');
  assert.equal(x.lastSeen.metadataDifference,true);
  assert.doesNotMatch(JSON.stringify(r),/private|secret/);
});
test('reject ambiguous metadata, context changes, mixed modes, duplicate names and timestamps', () => {
  for (const change of [s=>s.complete=false,s=>delete s.extrasComplete,s=>s.extrasComplete='true',
    s=>s.nextCursor='',s=>s.tools.push(tool('B')),s=>s.tools[0].inputSchema=null,s=>s.at=at(0),
    s=>s.at='2026-02-29T00:00:00Z',s=>s.source='other',s=>s.scope='',s=>s.protocol='new',
    s=>s.profile='b',s=>s.tools[0].description=3,s=>s.unexpected=true]) {
    const data=one(), next=step(1,[tool('B')]);
    data.steps.push(next);
    change(next.snapshot);
    assert.throws(()=>timelineReport(data));
  }
  for (const data of [{...one(),mode:'hashes'}, {...one(),unknown:1},timeline({...one().steps[0],extra:true}),timeline()]) {
    assert.throws(()=>timelineReport(data));
  }
});
test('reject stale, duplicated, unknown or missing simulated decision targets and extra fields', () => {
  for (const change of [e=>e.action='grant',e=>e.tools=[],e=>e.tools=['ghost'],e=>e.tools=['read','read'],
    e=>e.observedAt=at(1),e=>e.extra=true,e=>delete e.action]) {
    const data=one();
    change(data.steps[0].decisions[0]);
    assert.throws(()=>timelineReport(data));
  }
  assert.throws(()=>timelineReport(timeline(step(0,[],[['review','read']]))));
  assert.throws(()=>timelineReport(timeline(step(0,[tool('A')],[['review','read'],['activate','read']]))));
});
test('shape, nesting, numeric and observation limits are explicit', () => {
  assert.throws(()=>timelineReport(timeline(...Array.from({length:513},(_,i)=>step(i,[])))));
  assert.throws(()=>timelineReport(timeline(step(0,Array.from({length:10001},(_,i)=>tool('A',String(i)))))));
  const input = one();
  let s = input.steps[0].snapshot.tools[0].inputSchema;
  s.bad=Infinity;
  assert.throws(()=>timelineReport(input));
  delete s.bad;
  for(let i=0;i<70;i++) s=s.items={};
  assert.throws(()=>timelineReport(input));
  assert.throws(()=>timelineReport({get steps(){assert.fail('getter must not be used');}}),TypeError);
});
