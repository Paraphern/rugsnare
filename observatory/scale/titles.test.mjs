import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {list,project} from '../contract.mjs';
import {stdio} from '../run.mjs';
import {titleFree,strip,titleEvidence} from './titles.mjs';
const a={name:'lookup',description:'Read a record',inputSchema:{type:'object',properties:{title:{type:'string',title:'Title'}}}};
const b={...a,inputSchema:{type:'object',properties:{title:{type:'string'}}}};
const hash=titleFree([a]);
test('additional digest keeps the original schema, names, descriptions and defaults',()=>{
  assert.equal(hash,titleFree([b]));
  assert.notDeepEqual(project([a]),project([b]));
  const edited=inputSchema=>titleFree([{...a,inputSchema}]);
  for(const s of [{type:'object',properties:{}},{...a.inputSchema,default:{title:'Title'}},
    {...a.inputSchema,const:{title:'Title'}},{...a.inputSchema,required:['title']},
    {...a.inputSchema,properties:{title:{type:'integer'}}},{...a.inputSchema,description:'x'}])
    assert.notEqual(hash,edited(s));
  assert.notEqual(hash,titleFree([{...a,name:'other'}]));
  assert.notEqual(hash,titleFree([{...a,description:''}]));
  assert.deepEqual(Object.keys(strip(JSON.parse('{"properties":{"__proto__":{"title":"t"}}}')).properties),['__proto__']);
  assert.equal(titleFree([{...a,outputSchema:{type:'string',title:'ok'}}]),titleFree([{...a,outputSchema:{type:'string'}}]));
});
test('a shadow requires two measured adjacent accepted rows and cannot replace a prior acceptance',()=>{
  const record=()=>({id:'B001',kind:'drift',gapDays:0,at:'a',attemptAt:'a',status:'ok',added:0,removed:0,description:0});
  const old={columns:{13:'titleFreeV1'},row:{0:'B001',1:'ok',13:hash}};
  assert.equal(titleEvidence(record(),old,null,hash),'schema_title_only');
  assert.equal(titleEvidence(record(),null,null,hash),'unmeasured');
  assert.equal(titleEvidence({...record(),gapDays:1},old,null,hash),'unmeasured');
  assert.equal(titleEvidence({...record(),added:1},old,null,hash),'other_fields');
  assert.equal(titleEvidence({...record(),attemptAt:'b'},old,old,'e'.repeat(64)),'schema_title_only');
  assert.equal(titleEvidence(record(),old,null,'f'.repeat(64)),'other_schema_change');
  assert.equal(titleEvidence(record(),{columns:[],row:[]},null,hash),'unmeasured');
});
test('optional diagnostics leave the normal listing intact even if unavailable',async()=>{
  const rpc=m=>m.id===1?{id:1,result:{protocolVersion:'2025-06-18'}}:{id:m.id,result:{tools:[a]}};
  const reference=await list(rpc);
  assert.deepEqual(await list(rpc,()=>{throw Error('fixture');}),reference);
  let actual;
  const script="const line=require('node:readline').createInterface({input:process.stdin});line.on('line',s=>{const m=JSON.parse(s);if(m.id)console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:m.id===1?{protocolVersion:'2025-06-18'}:{tools:"+JSON.stringify([a])+"}}))})";
  const child=spawn(process.execPath,['-e',script],{stdio:['pipe','pipe','pipe']});
  assert.deepEqual(await stdio(child,5000,tools=>{actual=titleFree(tools);}),reference);
  assert.equal(actual,hash);
});
