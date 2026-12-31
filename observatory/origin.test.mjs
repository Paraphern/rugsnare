import {test} from 'node:test';
import assert from 'node:assert/strict';
import {logOrigin} from './origin.mjs';

const env={GITHUB_SHA:'a'.repeat(40),GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'2',GITHUB_JOB:'collect',
  GITHUB_REPOSITORY:'Paraphern/rugsnare',GITHUB_REF:'refs/heads/main',EXTRA:'omit'};
const image='sha256:'+'1'.repeat(64), key='rs-718db798-595b-4009-affb-981464460b7a';
const tool=n=>Object.fromEntries(['name','description','input','output','annotations','tool'].map((k,i)=>[k+'Hash',(n+i).toString(16).repeat(64)]));
function input(py=false){
  const m=py?{id:'A042',kind:'pypi'}:{id:'A001',kind:'npm'};
  const a={id:m.id,status:'ok',at:'2026-12-30T00:00:00.001Z',profile:'a'.repeat(64),version:'1.0',protocol:'2025-06-18',tools:[tool(2),tool(1)]};
  const origin={kind:py?'pip-v1':'npm-v1',count:3,versionSet:'2'.repeat(64),distributionSet:'3'.repeat(64),unrelated:'omit'};
  return [m,image,key,origin,a,{...structuredClone(a),at:'2026-12-30T00:00:01.001Z'},env,py?'1':'0'];
}
function line(args) {
  const values=[];
  logOrigin(...args,x=>values.push(x));
  assert.ok(values.length<=1);
  if (!values.length) return null;
  assert.ok(values[0].startsWith('RS_ORIGIN_V1 '));
  assert.ok(!values[0].includes('omit')&&!values[0].includes(key));
  const result=JSON.parse(values[0].slice('RS_ORIGIN_V1 '.length));
  assert.deepEqual(Object.keys(result).sort(),'run attempt sha shard id image installation primary control kind count versionSet distributionSet'.split(' ').sort());
  return result;
}
test('two fixed profiles only, one pair per installation, never log raw evidence',()=>{
  for (const py of [true,false]){
    const args=input(py), row=line(args);
    assert.equal(row.id,args[0].id);
    assert.equal(row.shard,Number(py));
    assert.notEqual(row.primary,row.control);
    for(const k of ['primary','control','installation'])assert.match(row[k],/^[a-f0-9]{64}$/);
    args[4].tools.reverse();
    assert.deepEqual(line(args),row);
    args[4].tools[0].outputHash='f'.repeat(64);
    assert.notEqual(line(args).primary,row.primary);
    assert.equal(line(args).control,row.control);
    args[2]=key.replace('718d','818d');
    assert.notEqual(line(args).installation,row.installation);
  }
});
test('partial distribution evidence remains partial, never inferred',()=>{
  const args=input(); args[3].distributionSet=null;
  assert.equal(line(args).distributionSet,null);
  assert.equal(line(args).versionSet,args[3].versionSet);
});
test('omit invalid environment, shard, role, time, identity or package inventory',()=>{
  for (const mutate of [x=>x[0].id='A003',x=>x[1]='x',x=>x[2]='x',x=>x[3].count='7',
      x=>x[3].versionSet=['0'.repeat(64)],x=>x[3].distributionSet=undefined,x=>x[3].kind='pip-v1',
      x=>x[4].status='error',x=>x[4].tools.push(x[4].tools[0]),x=>x[4].at=x[5].at,x=>x[5]=null,
      x=>x[5].id='A042',x=>x[5].version='b',x=>x[5].profile='b'.repeat(64),
      x=>x[5].protocol='other',x=>x[7]='1',x=>x[6]={...env,GITHUB_JOB:'report'},
      x=>x[6]={...env,GITHUB_REF:'refs/heads/other'},x=>x[6]={...env,GITHUB_RUN_ATTEMPT:'0'}]){
    const args=input(); mutate(args); assert.equal(line(args),null);
  }
});
test('failure writing optional diagnostic leaves the pair unchanged',()=>{
  const args=input(),copy=structuredClone(args);
  logOrigin(...args,()=>{throw Error('fixture');});
  assert.deepEqual(args,copy);
});
