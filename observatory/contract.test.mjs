import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import https from 'node:https';
import {Readable, Writable} from 'node:stream';
import {members,list,hosted,project} from './contract.mjs';
import {prepArgs,runArgs,stdio} from './run.mjs';

const tool={name:'tool',inputSchema:{type:'object'},description:'untrusted prose'};
const init={id:1,result:{protocolVersion:'2025-06-18'}};
test('direct initialization advertises the checked-out RugSnare version',async()=>{
  const pkg=JSON.parse(readFileSync(new URL('../product/package.json',import.meta.url)));
  assert.ok(typeof pkg.version==='string' && pkg.version.trim());
  const messages=[];
  await list(async msg=>{
    messages.push(msg);
    if(msg.id===1)return init;
    if(msg.id===2)return {id:2,result:{tools:[tool]}};
  });
  assert.equal(messages[0].method,'initialize');
  assert.deepEqual(messages[0].params.clientInfo,{name:'rugsnare',version:pkg.version});
});

test('hosted listings keep the negotiated protocol through notification and pagination',async t=>{
  const headers=[];
  const agreed='2025-03-26';
  const replies=[{id:1,result:{protocolVersion:agreed}},null,
    {id:2,result:{tools:[tool],nextCursor:'two'}},
    {id:3,result:{tools:[{...tool,name:'tool2'}]}}];
  // Exercise the HTTP header builder without opening a socket.
  t.mock.method(https,'request',(_url,options,respond)=>{
    const reply=replies[headers.length];
    headers.push(options.headers['mcp-protocol-version']);
    const req=new Writable({write(_chunk,_encoding,done){done();}});
    req.once('finish',()=>respond(Object.assign(Readable.from(reply?[JSON.stringify(reply)]:[]),
      {statusCode:reply?200:202,headers:{'content-type':'application/json'}})));
    return req;
  });
  const result=await hosted(members.find(m=>m.id==='A005'));
  assert.equal(result.protocol,agreed);
  assert.equal(result.tools.length,2);
  assert.deepEqual(headers,['2025-06-18',agreed,agreed,agreed]);
});

test('fixed profiles and isolation on every local launcher',async()=>{
  assert.equal(members.length,100);
  const old=JSON.parse(readFileSync(new URL('../drift-feed/servers.json',import.meta.url)));
  for(const [i,m] of members.entries()){
    assert.equal(m.id,i===74?'R001':'A'+String(i+1).padStart(3,'0'));
    if(m.kind==='https'){assert.equal(m.url,old[i].url);continue;}
    const prep=prepArgs(m,'v','ref');
    const entry=m.kind==='npm'?'/bundle/node_modules/'+m.name+'/bin.js':m.kind==='pypi'?'/bundle/site/bin/'+m.bin:'/bundle/entry';
    const args=runArgs(m,'v','ref',entry);
    for(const item of ['--network=none','--read-only','--user=65534:65534','--cap-drop=ALL','--security-opt=no-new-privileges'])
      assert.ok(args.includes(item));
    assert.ok(args[args.indexOf('--mount')+1].endsWith('readonly'));
    assert.equal(args.filter(x=>x==='--mount').length,1);
    assert.ok(!JSON.stringify([args,prep]).match(/docker\.sock|GITHUB_|GH_TOKEN/));
    assert.throws(()=>runArgs(m,'v','ref','/bundle/../elsewhere'));
  }
  await assert.rejects(hosted({...members[4],url:'https://example.invalid/'}),/invalid_profile/);
});
test('only initialization and full listing, no raw tool data',async()=>{
  const methods=[];
  const data=await list(async msg=>{
    methods.push(msg.method);
    if(msg.id===1)return init;
    if(msg.id===2)return {id:2,result:{tools:[tool],nextCursor:'two'}};
    if(msg.id===3){assert.equal(msg.params.cursor,'two');return {id:3,result:{tools:[{...tool,name:'tool2'}]}};}
  });
  assert.deepEqual(methods,['initialize','notifications/initialized','tools/list','tools/list']);
  assert.equal(data.tools.length,2);
  assert.ok(!JSON.stringify(data).includes(tool.description));
});
test('unusable catalogs do not create removals',async()=>{
  for(const ts of [[],[tool,tool],[{name:'bad'}]])assert.throws(()=>project(ts));
  await assert.rejects(list(async m=>m.id===1?init:{id:m.id,result:{tools:[tool],nextCursor:'loop'}}),/incomplete/);
});
test('real child transport using an offline synthetic fixture',async()=>{
  const fake='const rl=require("node:readline").createInterface({input:process.stdin});rl.on("line",s=>{const m=JSON.parse(s); if(m.id) console.log(JSON.stringify({jsonrpc:"2.0",id:m.id,result:m.id===1?{protocolVersion:"2025-06-18"}:{tools:['+JSON.stringify(tool)+']}}));});';
  const child=code=>spawn(process.execPath,['-e',code],{stdio:['pipe','pipe','ignore']});
  assert.deepEqual((await stdio(child(fake))).tools,project([tool]));
  await assert.rejects(stdio(child('process.exit(1)')),/start_exit/);
  await assert.rejects(stdio(child('setInterval(()=>{},1000)'),100),/listing_timeout/);
});

test('startup diagnostics return a closed code without forwarding text',async()=>{
  const processInfo=spawn(process.execPath,['-e','console.error("API key required: private example");process.exitCode=1;'],{stdio:['pipe','pipe','pipe']});
  await assert.rejects(stdio(processInfo),e=>e.message==='authentication_hint');
});
