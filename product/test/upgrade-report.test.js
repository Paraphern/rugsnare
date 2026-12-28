import test from 'node:test';
import assert from 'node:assert/strict';
import {upgradeReport as run} from '../src/upgrade-report.js';
const snapshot=()=>({source:'demo',scope:'local',profile:'a',protocol:'v',complete:true,extrasComplete:true,
  tools:['edit','read'].map(name=>({name,inputSchema:{type:'object',properties:{title:{type:'string'}}}}))});
const pair=()=>({mode:'descriptors',before:snapshot(),after:snapshot()});
const hashed=()=>{
  const p=pair();p.mode='hashes';
  for(const s of [p.before,p.after])s.tools=s.tools.map((_,i)=>({nameHash:String(i).repeat(64),descriptionHash:'a'.repeat(64),inputHash:'b'.repeat(64),outputHash:'c'.repeat(64)}));
  return p;
};
test('explicit null differs from absent, values stay private',()=>{
  const p=pair();
  p.before.tools[0].inputSchema.properties.title.default=null;
  p.before.tools[0].description='private';
  const r=run(p);
  assert.deepEqual(r.rows[0].fields,['description','inputSchema']);
  assert.deepEqual(r.rows[0].details,[{path:'/inputSchema/properties/title/default',operation:'removed',before:'null',after:'absent'}]);
  assert.equal(JSON.stringify(r).includes('private'),false);
  assert.equal(r.summary.hidden,1);
});
test('pointers for keywords and properties are distinct, including __proto__',()=>{
  const p=pair();
  for(const s of [p.before,p.after])s.tools[0].inputSchema.properties=JSON.parse('{"a/b~":{},"__proto__":{},"default":{}}');
  for(const x of Object.values(p.after.tools[0].inputSchema.properties))x.default='private';
  const r=run(p);
  assert.deepEqual(r.rows[0].details.map(x=>x.path),['a~1b~0','__proto__','default'].map(k=>'/inputSchema/properties/'+k+'/default'));
  assert.ok(!JSON.stringify(r).includes('private'));
});
test('enum, required, additionalProperties and both schema directions',()=>{
  const p=pair();
  const t=p.after.tools[0];Object.assign(t.inputSchema,{additionalProperties:false,required:['title']});
  t.inputSchema.properties.title.enum=['private'];t.outputSchema={type:'object'};
  const r=run(p);
  assert.deepEqual(r.rows[0].details.map(x=>x.path).sort(),['/inputSchema/additionalProperties','/inputSchema/properties/title/enum','/inputSchema/required','/outputSchema']);
  assert.ok(!JSON.stringify(r).includes('private'));
});
test('examples are checked offline and do not transfer permission',()=>{
  const p=pair(); p.after.tools[0].inputSchema.required=['title'];
  p.examples=[{tool:'edit',id:'a',arguments:{}},{tool:'read',id:'b',arguments:{title:'private'}}];
  const r=run(p);
  assert.deepEqual(r.sampleResults.map(x=>x.status),['breaking','compatible']);
  assert.equal(r.rows[0].breakingExamples,1);
  assert.equal(r.authorization,'not_evaluated');assert.equal(r.summary.hidden,0);
  assert.ok(!JSON.stringify(r).includes('private'));
});
test('output example measures just the supplied response',()=>{
  const p=pair();p.before.tools[0].outputSchema={type:'object',required:['title']};
  p.after.tools[0].outputSchema={type:'object'};
  p.examples=[{id:'p',tool:'edit',response:{}}];assert.equal(run(p).sampleResults[0].status,'breaking');
});
test('metadata-only signals remain visible',()=>{
  const p=pair();p.before.tools[1].annotations={readOnlyHint:true};
  const r=run(p);assert.equal(r.metadata,'changed');assert.equal(r.summary.affected,0);
  assert.equal(r.summary.metadataOnly,1);assert.equal(r.rows.length,2);
});
test('hash mode no fabricated schema paths and full display if metadata unavailable',()=>{
  const p=hashed();p.after.tools[0].outputHash='e'.repeat(64);
  const r=run(p);assert.equal(r.rows[0].details,null);assert.equal(r.rows.length,2);
  assert.deepEqual(r.rows[0].fields,['outputSchema']);
  p.before.extrasDigest=p.after.extrasDigest='f'.repeat(64);
  const c=run(p),f=run(p,{full:true});
  assert.equal(c.rows.length,1);assert.equal(f.rows.length,2);assert.equal(c.authorization,f.authorization);
  assert.deepEqual(c.rows[0],f.rows[0]);
  p.after.extrasDigest='d'.repeat(64);assert.equal(run(p).rows.length,2);
});
test('reject malformed or unexpected hash fields and direct examples in hash mode',()=>{
  for(const change of [p=>p.before.tools[0].inputHash='t',p=>p.before.tools[0].unhandledHash='x',p=>p.after.extrasDigest='bad',p=>p.examples=[{}]]){
    const p=hashed();change(p);assert.throws(()=>run(p));
  }
});
test('reordering is inert and identity replacement stays an addition and removal',()=>{
  const p=pair();p.after.tools.reverse();assert.equal(run(p).summary.affected,0);
  p.after.tools[0].name='other';const r=run(p);
  assert.deepEqual([r.summary.total,r.summary.added,r.summary.removed],[3,1,1]);
});
test('context changes abstain, missing and incomplete data fail closed',()=>{
  for(const k of ['source','scope','profile','protocol']){
    const p=pair();p.after[k]='different';assert.equal(run(p).summary,null);
    assert.deepEqual(run(p).boundaries,[k]);delete p.after[k];assert.throws(()=>run(p));
  }
  for(const change of [s=>s.nextCursor='',s=>s.complete=false,s=>s.tools=[],s=>s.tools.push(s.tools[0]),s=>s.tools[0].inputSchema=null]){
    const p=pair();change(p.after);assert.throws(()=>run(p));
  }
});
test('dates must form a forward UTC interval when supplied',()=>{
  const p=pair();p.before.at='2026-02-28T00:00:00Z';assert.throws(()=>run(p));
  for(const t of ['2026-02-30T00:00:00Z',p.before.at,'yesterday']){p.after.at=t;assert.throws(()=>run(p));}
  p.after.at='2026-03-01T00:00:00.001Z';assert.equal(run(p).comparability,'matched');
});
test('detail truncation is explicit and cannot hide an affected row',()=>{
  const p=pair();for(let i=0;i<130;i++)p.after.tools[0].inputSchema.properties['k'+i]={};
  const r=run(p);assert.equal(r.rows[0].details.length,128);assert.equal(r.rows[0].truncated,true);assert.equal(r.summary.affected,1);
});
test('adaptive display is based on rows saved, never total rows',()=>{
 const p=pair();p.before.tools[0].description='old';
 for(let i=0;i<8;i++)for(const s of [p.before,p.after])s.tools.push({name:'x'+i,inputSchema:{}});
 assert.equal(run(p,{minHidden:10}).summary.hidden,0);
 for(const s of [p.before,p.after])s.tools.push({name:'last',inputSchema:{}});
 assert.equal(run(p,{minHidden:10}).summary.hidden,10);assert.throws(()=>run(p,{minHidden:-1}));
});
