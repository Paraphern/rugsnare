// Compare archived whole-catalog keys. Never import or launch a scanner.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';

const file = process.argv[3] || new URL('../../product/src/driftfeed.mjs', import.meta.url);
const body = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const logic = body.match(/^function compareSnapshots\(prev, curr\) \{[\s\S]*?^\}/m)?.[0];
assert.ok(logic);
assert.equal(createHash('sha256').update(logic).digest('hex'),
  'a700bb21e8f9c37b13d96f995957426847ec626838ccc8723da6602e087cb2a3');
const compare = runInNewContext('(' + logic + ')', Object.create(null), {timeout: 1000});
const state = JSON.parse(readFileSync(process.argv[2], 'utf8'));
assert.equal(state.format, 'rugsnare.watch/1');
const snap = (id, hash) => ({tools: [{name:id, hash}], prompts: []});
function changed(id, a, b) {
  const events = compare(snap(id, a), snap(id, b)).changes;
  if (!events.length) return false;
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'DRIFT');
  return true;
}
assert.equal(changed('control','a','a'),false);
assert.equal(changed('control','a','b'),true);
const out = {paired:0, drift:0, constant:0, boundaries:0, againstOrigin:0,
             persisted:0, returns:0, inside:0, insideDrift:0, insideFixed:0};
const context = new Map(), journal = new Map();
const core = x => [x.at, x.digest, x.size, x.origin, x.setup];
const startsAt = Date.parse(state.history[0].at);
const ids = Object.keys(state.members).sort();
assert.deepEqual(ids,Array.from({length:100},(_,i)=>'A'+String(i+1).padStart(3,'0')));
const daily = ids.filter(k=>!['A034','A061','A075','A090'].includes(k));
let lastDay=-Infinity;
for (const day of state.history) {
  assert.ok(Date.parse(day.at)>lastDay);
  lastDay=Date.parse(day.at);
  assert.deepEqual(Object.keys(day.by_member).sort(),daily);
  const expected=[];
  for(const key of daily){
    const status=day.by_member[key];
    if(status==='seed'){
      assert.ok(!context.has(key));
      const first=state.members[key].first;
      assert.ok(first && Date.parse(first.at)<=lastDay);
      context.set(key,{cursor:core(first),anchor:first.digest});
      journal.set(key,{steps:0,changes:0,fixed:0,boundaries:0});
    }
    if(['boundary','changed','unchanged'].includes(status))expected.push(key);
  }
  assert.deepEqual(day.steps.map(x=>x.id).sort(),expected);
  for (const step of day.steps) {
    const {id,before,after,status} = step;
    const item=context.get(id), counts=journal.get(id);
    assert.deepEqual(core(before),item.cursor);
    assert.equal(day.by_member[id], status);
    assert.ok(Date.parse(before.at)<Date.parse(after.at) && Date.parse(after.at)<=lastDay);
    item.cursor=core(after);
    if (before.origin !== after.origin || before.setup !== after.setup) {
      assert.equal(status,'boundary');
      item.anchor=after.digest;
      assert.equal(step.start,item.anchor);
      assert.equal(step.versus_start,false);
      out.boundaries++;
      counts.boundaries++;
      continue;
    }
    const drift = changed(id, before.digest, after.digest);
    assert.equal(step.start,item.anchor);
    const original = changed(id, item.anchor, after.digest);
    counts.steps++;
    counts.changes+=Number(drift);
    counts.fixed+=Number(drift && before.size===after.size);
    out.persisted+=Number(original&&!drift);
    out.returns+=Number(!original&&drift);
    if(Date.parse(before.at)>=startsAt){
      out.inside++;
      out.insideDrift+=Number(drift);
      out.insideFixed+=Number(drift&&before.size===after.size);
    }
    assert.equal(status, drift ? 'changed' : 'unchanged');
    assert.equal(original, step.versus_start);
    out.paired++;
    out.drift += Number(drift);
    out.constant += Number(drift && before.size === after.size);
    out.againstOrigin += Number(original);
  }
}
const s = state.summary;
assert.deepEqual([out.paired,out.drift,out.constant,out.boundaries],
  [s.steps,s.changes,s.same_size,s.boundaries]);
for(const id of daily){
  const member=state.members[id];
  if (!context.has(id)) { assert.equal(member.last,null); continue; }
  assert.deepEqual(context.get(id).cursor,core(member.last));
  for (const [k,v] of Object.entries(journal.get(id)))assert.equal(member[k],v);
}
const study=state.research.observations_v2.full;
assert.deepEqual([out.paired,out.drift,out.constant,out.againstOrigin],
  [study.all.pairs,study.all.changed,study.all.constant,study.all.baseline_differences]);
const inner=study.fully_inside.all;
assert.deepEqual([out.persisted,out.returns,out.inside,out.insideDrift,out.insideFixed],
  [study.all.persistent,study.all.returns,inner.pairs,inner.changed,inner.constant]);
console.log(JSON.stringify(out));
