import test from 'node:test';
import assert from 'node:assert/strict';
import {shape} from './classify.mjs';
test('do not erase user fields named title or description',()=>{
  assert.equal(shape({properties:{title:{type:'string'}}},{properties:{}}).docOnly,false);
  assert.equal(shape({const:{title:'a'}},{const:{title:'b'}}).docOnly,false);
  assert.equal(shape({properties:{title:{type:'string'}}},{properties:{title:{type:'integer'}}}).docOnly,false);
  assert.equal(shape({properties:{a:{title:'A'}}},{properties:{a:{title:'B'}}}).docOnly,true);
  assert.equal(shape({properties:{a:{title:'A'}}},{properties:{a:{title:'B',default:1}}}).docOnly,false);
  assert.equal(shape({items:{description:'a'}},{items:{description:'b'}}).docOnly,true);
  assert.equal(shape(null,{title:'new'}).docOnly,false);
  assert.equal(shape({enum:['a','b']},{enum:['b','a']}).docOnly,false);
  assert.equal(shape({required:['a']},{required:['b']}).docOnly,false);
  assert.equal(shape({oneOf:[{type:'object',title:'a'}]},{oneOf:[{type:'object',title:'b'}]}).docOnly,true);
});
