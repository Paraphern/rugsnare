import test from 'node:test';
import assert from 'node:assert/strict';
import {research} from './research.mjs';
function row(id,overrides={}){
  return {id,packageKind:'pypi',at:'now',kind:'drift',gapDays:0,sameSize:true,versionChanged:false,
    control:{primaryAt:'now',kind:'identical'},count:5,added:0,removed:0,modified:1,description:0,
    input:1,output:0,annotations:0,...overrides};
}
test('missing pairs yield null rates and no review',()=>{
  const r=research({rows:[row('B001',{kind:'first'}),row('B002',{kind:'error'})]});
  assert.equal(r.adjacent.rate,null);
  assert.equal(r.adjacent.modifiedShare,null);
  assert.equal(r.allComparable.shareMissedByCount,null);
  assert.deepEqual(r.review,[]);
});
test('separate unchanged counts, version-only transitions, retained tools and adjacent repeats',()=>{
  const r=research({rows:[row('B001'),row('B002',{control:{kind:'unstable_catalog',primaryAt:'now'}}),
    row('B003',{gapDays:2}),row('B004',{control:{kind:'identical',primaryAt:'later'},added:1,removed:1}),
    row('B005',{versionChanged:true,kind:'same',modified:0,input:0})]});
  assert.equal(r.allComparable.pairs,5);
  assert.equal(r.adjacent.pairs,4);
  assert.equal(r.adjacent.versionOnly,1);
  assert.equal(r.adjacent.modifiedShare,3/19);
  assert.equal(r.stableLaterRestart.sameVersionAndCountDrift,1);
  assert.equal(r.byRegistry.pypi.cooccurrence,true);
  assert.equal(r.byRegistry.npm.cooccurrence,false);
  assert.equal(r.byRegistry.pypi.stableLaterRestart.pairs,2);
  assert.deepEqual(r.review.map(r=>r.id),['B001','B002','B004']);
  assert.throws(()=>research({rows:[row('B001',{added:6})]}));
});
