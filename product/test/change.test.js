import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureKeys, readVerifiedPins, signPinsFile } from '../src/receipts.js';
import { ensureServer, savePins, pinTool } from '../src/pins.js';
import { toolHash, presentationHash, surfaceHash } from '../src/hash.js';
import { executeChange } from '../src/change-command.js';
import { instructionsDigest } from '../src/instructions.js';

const cli=fileURLToPath(new URL('../src/cli.js',import.meta.url));
const tool=(name,description=name)=>({name,description,inputSchema:{type:'object',properties:{}}});
async function setup(t) {
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'rug-review-'));
  const state={tools:[tool('write'),tool('read')],init:{protocolVersion:'2025-06-18',
    capabilities:{},serverInfo:{name:'example',version:'1'}},methods:[]};
  const server=http.createServer(async(req,res)=>{
    let body='';
    for await (const chunk of req) body+=chunk;
    const {method,id}=JSON.parse(body);
    state.methods.push(method);
    if (id==null) return res.writeHead(202).end();
    const result=method==='initialize' ? state.init : method==='tools/list' ?
      state.page ?? {tools:state.tools} : {prompts:[],resources:[]};
    res.writeHead(200,{'content-type':'application/json'});
    const bytes=Buffer.from(JSON.stringify({jsonrpc:'2.0',id,result}));
    const split=bytes.indexOf('Ч');
    if (split!==-1) {
      res.write(bytes.subarray(0,split+1));
      return setImmediate(()=>res.end(bytes.subarray(split+1)));
    }
    res.end(bytes);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();server.closeAllConnections();fs.rmSync(cwd,{force:true,recursive:true,maxRetries:3});});
  const url='http://127.0.0.1:'+server.address().port+'/mcp';
  const pins={version:1,servers:{}};
  const svc=ensureServer(pins,'svc',{url});
  svc.instructionsHash=null;
  for (const x of state.tools) pinTool(svc,x,toolHash(x)).reviewDigest=presentationHash(x);
  svc.surfaceHash=surfaceHash(state.tools);
  ensureKeys(cwd);
  const write=()=>{savePins(pins,cwd);signPinsFile(cwd);};
  write();
  function stored() {
    const current=readVerifiedPins(cwd);
    assert.equal(current.verdict.status,'ok');
    return current.pins.servers.svc;
  }
  const run=(action,...args)=>executeChange([action,'svc',...args],{},cwd);
  const command=(...args)=>promisify(execFile)(process.execPath,[cli,...args],{cwd,timeout:60000});
  return {cwd,url,svc,write,stored,state,run,command,dir:path.join(cwd,'.rugsnare','change-history')};
}
function choice(review,name) {
  const q=review.queue.find(item=>item.target===name);
  return [...(name===null?['--instructions']:['--tool',name]),'--confirm',q.ticket];
}

test('forecast is read only and reports scope, never a dispatch decision',async t=>{
  const {state,run,stored,dir}=await setup(t);
  const before=stored();
  state.tools=[tool('read','customer-specific content'),tool('list')];
  const report=await run('forecast');
  assert.equal(report.authorization,'not_evaluated');
  assert.deepEqual(report.affectedApprovals,['read','write']);
  assert.deepEqual(report.newOrUnapproved,['list']);
  assert.equal(JSON.stringify(report).includes('customer-specific'),false);
  assert.deepEqual(stored(),before);
  assert.equal(fs.existsSync(dir),false);
  assert.deepEqual(state.methods,['initialize','notifications/initialized','tools/list']);
});

test('accept one exact version; second pending approval is still independent',async t=>{
  const {state,run,stored}=await setup(t);
  const before=stored();
  state.tools=[tool('write','v2'),tool('read','v2'),tool('list')];
  const report=await run('inspect');
  assert.equal(report.requests,3);
  assert.equal((await run('show','1','--tool','read')).after.description,'v2');
  const first=await run('accept',...choice(report,'read'));
  assert.ok(first.pinsChanged && first.restartRequired && first.backup);
  assert.deepEqual(stored().tools.write,before.tools.write);
  assert.equal(stored().tools.read.description,'v2');
  assert.equal(stored().surfaceHash,surfaceHash([state.tools[1],tool('write')]));
  assert.equal(Object.hasOwn(stored().tools,'list'),false);
  await assert.rejects(run('accept',...choice(report,'read')),/Stale/);
  const again=await run('inspect');
  assert.equal(again.requests,0);
  assert.deepEqual(choice(again,'write'),choice(report,'write'));
  await run('accept',...choice(report,'write'));
  assert.equal(stored().tools.write.description,'v2');
  const previous=await run('replay',String(first.seq));
  assert.ok(previous.signed && previous.postState && previous.reproduced);
  assert.equal(previous.event.request,1);
  assert.equal(state.methods.includes('tools/call'),false);
});

test('shared instructions require a separate fresh decision',async t=>{
  const {state,run,stored}=await setup(t);
  state.init.instructions='Читать локально';
  state.tools[1].description='v2';
  const old=stored(), review=await run('inspect');
  assert.deepEqual(review.instructionGuardAffected,['read','write']);
  await assert.rejects(run('accept',...choice(review,'read')),/instructions first/);
  await run('accept',...choice(review,null));
  assert.equal(stored().instructionsHash,instructionsDigest(state.init));
  assert.deepEqual(stored().tools,old.tools);
  await assert.rejects(run('accept',...choice(review,'read')),/Stale/);
  assert.equal((await run('forecast')).instructions,'same');
});

test('decline suppresses duplicates, re-opening issues a fresh ticket',async t=>{
  const {run,state,stored}=await setup(t);
  const old=stored();
  state.tools[1].description='v2';
  const review=await run('inspect');
  const again=await run('inspect');
  assert.equal(again.requests,0);
  assert.equal(again.queue[0].observations,2);
  assert.equal(review.queue[0].ticket,again.queue[0].ticket);
  await run('decline',...choice(review,'read'));
  await assert.rejects(run('accept',...choice(review,'read')),/Stale/);
  const closed=await run('inspect');
  assert.equal(closed.queue[0].status,'declined');
  assert.equal(closed.requests,0);
  await assert.rejects(run('accept',...choice(closed,'read')),/Stale/);
  const next=await run('inspect','--reopen');
  assert.equal(next.requests,1);
  assert.notEqual(next.queue[0].ticket,review.queue[0].ticket);
  assert.deepEqual(stored(),old);
  await run('accept',...choice(next,'read'));
});

test('reject stale candidate, changed server identity, wrong target and intervening observation',async t=>{
  const {run,state,stored}=await setup(t);
  const old=stored();
  state.tools[1].description='v2';
  const review=await run('inspect');
  const apply=()=>run('accept',...choice(review,'read'));
  state.tools[1].title='Late change';
  await assert.rejects(apply(),/Stale/);
  delete state.tools[1].title;
  state.init.serverInfo.version='2';
  await assert.rejects(apply(),/Stale/);
  state.init.serverInfo.version='1';
  await assert.rejects(run('accept','--tool','write','--confirm',review.queue[0].ticket),/Stale/);
  state.tools[1].description='read';
  await run('inspect');
  state.tools[1].description='v2';
  await assert.rejects(apply(),/Stale/);
  assert.notEqual((await run('inspect')).queue[0].ticket,review.queue[0].ticket);
  assert.deepEqual(stored(),old);
});

test('new, removed and returned tools do not inherit approval',async t=>{
  const {state,stored,run}=await setup(t);
  state.tools=[tool('read'),tool('new')];
  const check=await run('inspect');
  await run('accept',...choice(check,'write'));
  assert.deepEqual(Object.keys(stored().tools),['read']);
  await run('accept',...choice(check,'new'));
  state.tools.push(tool('write'));
  assert.deepEqual((await run('forecast')).newOrUnapproved,['write']);
  assert.deepEqual(Object.keys(stored().tools),['new','read']);
});

test('unknown legacy instructions, measured absence and empty instructions are different',async t=>{
  const {state,svc,write,run}=await setup(t);
  delete svc.instructionsHash;
  write();
  const first=await run('inspect');
  assert.equal(first.instructions,'unmeasured');
  await run('accept',...choice(first,null));
  assert.equal((await run('forecast')).instructions,'same');
  state.init.instructions='';
  assert.equal((await run('forecast')).instructions,'changed');
  state.init.instructions=null;
  await assert.rejects(run('inspect'),/instructions/);
});

test('report-only metadata, output drift and active approvals remain distinct',async t=>{
  const {run,state,stored}=await setup(t);
  const prior=stored();
  state.tools[0].outputSchema={type:'object'};
  state.tools[1]._meta={ui:{resourceUri:'private identifier'}};
  const r=await run('inspect');
  assert.deepEqual(r.metadataReview,['read']);
  assert.deepEqual(r.affectedApprovals,['write']);
  assert.equal(JSON.stringify(r).includes('private identifier'),false);
  assert.deepEqual(stored(),prior);
  await run('accept',...choice(r,'read'));
  assert.deepEqual((await run('forecast')).metadataReview,[]);
  assert.deepEqual(stored().tools.write,prior.tools.write);
});

test('invalid or ambiguous pages fail without a decision',async t=>{
  const {state,run,stored,dir}=await setup(t);
  const old=stored();
  for (const page of [{}, {tools:[tool('read'),tool('read')]}, {tools:[tool('__proto__')]},
    {tools:[],nextCursor:'loop'}, {tools:[{name:'read'}]}]) {
    state.page=page;
    await assert.rejects(run('inspect'));
  }
  assert.equal(fs.existsSync(dir),false);
  assert.deepEqual(stored(),old);
});

test('revocations and concurrent writers stop selective acceptance',async t=>{
  const {run,state,stored,dir}=await setup(t);
  state.tools[1].description='update';
  const old=stored(), review=await run('inspect');
  const lock=path.join(dir,'writer.lock');
  fs.writeFileSync(lock,'');
  await assert.rejects(run('accept',...choice(review,'read')),/locked/);
  fs.unlinkSync(lock);
  fs.writeFileSync(path.join(dir,'..','revocations.json'),JSON.stringify({
    version:1,revoked:[{server:'svc',tool:'read'}]}));
  await assert.rejects(run('accept',...choice(review,'read')),/Revocation/);
  assert.deepEqual(stored(),old);
});

test('offline replay checks retained head, private contents and authenticated entries',async t=>{
  const {run,state,dir}=await setup(t);
  state.tools[1].description='v2';
  const first=await run('inspect');
  state.tools[1].description='v3';
  const second=await run('inspect');
  const count=state.methods.length;
  assert.equal((await run('history','--head',second.head)).events.length,2);
  await assert.rejects(run('history','--head',first.head),/invalid/);
  const replay=await run('replay','1','--head',second.head);
  assert.equal(replay.reproduced,true);
  assert.equal(state.methods.length,count);
  const snapshot=path.join(dir,replay.event.snapshot+'.json');
  fs.writeFileSync(snapshot,'{}');
  await assert.rejects(run('replay','1'),/invalid/);
  const events=path.join(dir,fs.readdirSync(dir).find(n=>n.endsWith('.jsonl')));
  const raw=fs.readFileSync(events,'utf8');
  fs.writeFileSync(events,raw.split('\n')[0]+'\n');
  await assert.rejects(run('history','--head',second.head),/invalid/);
  fs.writeFileSync(events,raw.replace('"inspect"','"accept"'));
  await assert.rejects(run('history'),/invalid/);
});

test('CLI HTTP scan, instructions-only diff, signed selective decision and broad-approve guard',async t=>{
  const {state,stored,command,url}=await setup(t);
  const args=['--server','svc','--url',url];
  await command('scan',...args);
  const before=stored();
  assert.ok(before.reviewRegistration && before.tools.read.reviewDigest);
  await command('scan',...args);
  assert.deepEqual(stored(),before);
  state.init.instructions='Читать документы';
  await assert.rejects(command('diff',...args),e=>e.code===1 && /INSTRUCTIONS/.test(e.stdout));
  await assert.rejects(command('approve','svc','--tool','read'),/server-wide/);
  assert.deepEqual(stored(),before);
  const report=JSON.parse((await command('change','inspect','svc')).stdout);
  await command('change','accept','svc',...choice(report,null));
  assert.equal(stored().instructionsHash,instructionsDigest(state.init));
  await command('diff',...args);
});

test('signed trail distinguishes a repeat, prior review and active approval',async t=>{
  const {run,state}=await setup(t);
  state.tools[1].description='reviewed but declined';
  const review=await run('inspect');
  await run('decline',...choice(review,'read'));
  state.tools[1].annotations={readOnlyHint:true};
  await run('inspect');
  const latest=await run('inspect');
  const count=state.methods.length;
  const trail=await run('trail','--tool','read','--head',latest.head);
  assert.equal(trail.entries.length,4);
  const event=trail.entries.at(-1);
  assert.equal(event.lastSeen.state,'same');
  assert.deepEqual(event.lastReviewed.fields,['annotations']);
  assert.equal(event.lastReviewed.action,'decline');
  assert.equal(event.activeBefore,'changed');
  assert.equal(state.methods.length,count);
});

test('forecast shows strict, profile, expiry and catalog scope separately',async t=>{
  const {state,run,dir,svc,write}=await setup(t);
  state.tools[1].description='new version';
  fs.writeFileSync(path.join(dir,'..','access-profiles.json'),JSON.stringify({
    version:1,profiles:{local:[{server:'svc',tools:['write']}]}}));
  const result=await run('forecast','--access-profile','local');
  assert.deepEqual(result.affectedApprovals,['read']);
  assert.deepEqual(result.filtered.strict,[]);
  assert.deepEqual(result.filtered.catalog,['write']);
  assert.equal(result.filtered.excluded[0].reason,'profile-denied');
  svc.tools.read.pinnedAt='2020-01-01T00:00:00.000Z';
  write();
  const expired=await run('forecast','--approval-max-age','1800');
  assert.equal(expired.filtered.excluded[0].reason,'approval-expired');
  assert.deepEqual(expired.filtered.strict,[]);
  await assert.rejects(run('forecast','--access-profile','missing'),/profile/);
});

test('selective review uses the same configured context and stores no headers',async t=>{
  const {state,command,cwd,dir,url}=await setup(t);
  state.tools[1].description='v2';
  const save=v=>fs.writeFileSync(path.join(cwd,'private.json'),JSON.stringify({mcpServers:{
    svc:{url,headers:{'X-Example':v}}}}));
  save('fixture-only-private-value');
  const cfg=['--config','private.json'];
  const r=JSON.parse((await command('change','inspect','svc',...cfg)).stdout);
  for (const file of fs.readdirSync(dir))
    assert.ok(!fs.readFileSync(path.join(dir,file),'utf8').includes('fixture-only-private-value'));
  save('different');
  await assert.rejects(command('change','accept','svc',...cfg,...choice(r,'read')),/Stale/);
  save('fixture-only-private-value');
  await command('change','accept','svc',...cfg,...choice(r,'read'));
});

test('stdio review from a signed scan handles new shared instructions and independent approvals',async t=>{
  const {cwd,command,stored}=await setup(t);
  fs.writeFileSync(path.join(cwd,'local.cjs'),`
  const state=JSON.parse(require('node:fs').readFileSync('state.json'));
  require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const {id,method}=JSON.parse(line);
    if (id==null) return;
    const result=method==='initialize'?state.init:method==='tools/list'?{tools:state.tools}:{prompts:[],resources:[]};
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');
  });
  `);
  const config={mcpServers:{svc:{command:process.execPath,args:['local.cjs']}}};
  fs.writeFileSync(path.join(cwd,'mcp.json'),JSON.stringify(config));
  const args=['--config','mcp.json'];
  const data={init:{protocolVersion:'2025-06-18',capabilities:{},serverInfo:{name:'example',version:'1'}},
    tools:[tool('read'),tool('write')]};
  const save=()=>fs.writeFileSync(path.join(cwd,'state.json'),JSON.stringify(data));
  save();
  await command('scan',...args);
  data.init.instructions='Local guidance';
  data.tools[0].description='Updated';
  save();
  await assert.rejects(command('diff',...args),e=>e.code===1 && /INSTRUCTIONS/.test(e.stdout));
  const inspect=async()=>JSON.parse((await command('change','inspect','svc',...args)).stdout);
  const old=stored(), r=await inspect();
  await command('change','accept','svc',...choice(r,null),...args);
  assert.deepEqual(stored().tools,old.tools);
  await command('change','accept','svc',...choice(await inspect(),'read'),...args);
  assert.equal(stored().tools.read.description,'Updated');
  assert.deepEqual(stored().tools.write,old.tools.write);
  await command('diff',...args);
});

test('field digests identify removed metadata and changed extensions without recording their values',async t=>{
  const {run,command,stored,url,state}=await setup(t);
  const read=state.tools[1];
  read._meta={ui:{resourceUri:'private-sample'},x:'private-extra'};
  read.title='old title';
  await command('scan','--server','svc','--url',url);
  assert.ok(!JSON.stringify(stored()).includes('private-sample'));
  delete read.title;
  delete read._meta.ui.resourceUri;
  read._meta.x='private-changed';
  const review=await run('inspect');
  assert.equal(review.rows[0].strictAffected,false);
  const m=review.rows[0].detail.metadata;
  assert.equal(m.before,'digests');
  const changes=Object.fromEntries(m.changes.map(c=>[c.field,c.operation]));
  assert.deepEqual(changes,{'_meta.other':'modified','_meta.ui.resourceUri':'removed',title:'removed'});
  assert.equal(JSON.stringify(review).includes('private-changed'),false);
});

test('history and trail begin empty even when no directory has been created',async t=>{
  const {run,dir}=await setup(t);
  const history=await run('history');
  assert.deepEqual(history,{head:'0'.repeat(64),events:[]});
  assert.deepEqual((await run('trail','--tool','read')).entries,[]);
  await assert.rejects(run('history','--head','a'.repeat(64)),/invalid/);
  assert.equal(fs.existsSync(dir),false);
});

test('a peer decision observes without activating or reviewing this tool',async t=>{
  const {run,state}=await setup(t);
  state.tools[1].description='v2';
  const review=await run('inspect');
  state.tools[0].description='v3';
  const result=await run('accept',...choice(review,'read'));
  await run('inspect');
  const {entries}=await run('trail','--tool','write');
  assert.equal(entries.length,3);
  assert.equal(entries[1].seq,result.seq);
  assert.equal(entries[1].target,'read');
  assert.equal(entries[1].lastSeen.state,'changed');
  assert.equal(entries[2].lastSeen.state,'same');
  assert.equal(entries[2].activeBefore,'changed');
  assert.equal(entries[2].lastReviewed.state,'unmeasured');
});

test('overlapping tools/list pages cannot silently replace an earlier approval',async()=>{
  const {collectToolPages}=await import('../src/tool-pages.js');
  const page=(tools,nextCursor)=>({result:{tools,nextCursor}});
  for (const desc of ['read','new version']) {
    await assert.rejects(collectToolPages(({cursor})=>cursor
      ? page([tool('read',desc)]) : page([tool('read')],'second')),/duplicate/);
  }
  assert.equal((await collectToolPages(({cursor})=>cursor
    ? page([tool('other')]) : page([tool('read')],'second'))).length,2);
});
