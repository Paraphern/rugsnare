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
const out = {paired:0, drift:0, constant:0, boundaries:0, againstOrigin:0};
for (const day of state.history) {
  for (const step of day.steps) {
    const {id,before,after,status} = step;
    assert.ok(Date.parse(before.at) < Date.parse(after.at));
    if (before.origin !== after.origin || before.setup !== after.setup) {
      assert.equal(status,'boundary');
      out.boundaries++;
      continue;
    }
    const drift = changed(id, before.digest, after.digest);
    const original = changed(id, step.start, after.digest);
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
console.log(JSON.stringify(out));
