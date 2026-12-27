import test from 'node:test';
import assert from 'node:assert/strict';
import {classify} from './study.mjs';
const a={kind:'drift',at:'day2',updates:[{nameHash:'x',fields:['description','tool']}]};
const b={kind:'unstable_catalog',primaryAt:'day2',fieldsChanged:[{nameHash:'x',fields:['descriptionHash','toolHash']}]};
test('require identical names and identical fields before flagging variability',()=>{
  assert.equal(classify(a,b),'same_field_varies');
  assert.equal(classify(a,{...b,fieldsChanged:[{nameHash:'y',fields:['descriptionHash']}]}),'other_field_varies');
  assert.equal(classify(a,{...b,fieldsChanged:[{nameHash:'x',fields:['inputHash']}]}),'other_field_varies');
  assert.equal(classify(a,{...b,added:1}),'name_set_varies');
  assert.equal(classify(a,{...b,kind:'identical',fieldsChanged:[]}),'stable_on_restart');
  assert.equal(a.kind,'drift');
});
test('a later retry cannot establish repeatability for an earlier accepted catalog',()=>{
  assert.equal(classify(a,{...b,primaryAt:'later'}),'no_matching_control');
  assert.equal(classify(a,undefined),'no_matching_control');
  assert.equal(classify(a,{...b,kind:'lost_on_retry'}),'no_matching_control');
  assert.equal(classify({kind:'first'},b),'no_pair');
});
