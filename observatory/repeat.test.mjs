import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareAttempts} from './repeat.mjs';
import {project} from './contract.mjs';

const tools=[{name:'a',inputSchema:{type:'object'}},{name:'b',inputSchema:{type:'object'}}];
const last={profile:'fixture',protocol:'2025-06-18',version:'1',tools:project(tools)};
const changed=project([{...tools[0],inputSchema:{...tools[0].inputSchema,required:['text']}},
  {...tools[1],description:'Changed'}]);
const diff=opts=>compareAttempts('A001',{last},{last:{...last,...opts}});

test('a same-size release can change two independent fields',()=>{
  const r=diff({version:'2',tools:changed});
  assert.equal(r.kind,'release_catalog_change');
  assert.equal(r.inputHash,1);
  assert.equal(r.descriptionHash,1);
  assert.equal(r.added+r.removed,0);
  assert.equal(r.fieldsChanged.length,2);
  assert.equal(diff({version:'2'}).kind,'release_same_catalog');
});
test('separate instability, setup changes and retries',()=>{
  assert.equal(diff({tools:changed}).kind,'unstable_catalog');
  assert.equal(diff({profile:'other',version:'2',tools:changed}).kind,'different_setup');
  assert.equal(diff({protocol:'2025-11-25'}).kind,'different_setup');
  assert.equal(diff({tools:last.tools.slice().reverse()}).kind,'identical');
  assert.equal(compareAttempts('A001',{last},{error:{}}).kind,'lost_on_retry');
});
