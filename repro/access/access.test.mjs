import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.resolve(here, '../../product/src/cli.js');
for (const scenario of ['control','revoke']) {
  test('real RugSnare CLI stdio / '+scenario, {timeout: 10000}, async t => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-cli-access-'));
    const node = process.execPath;
    execFileSync(node, [path.join(here,'seed.mjs'),cwd]);
    const child = spawn(node,[cli,'run','--name','fixture','--mode','enforce','--approval-max-age','60','--',node,path.join(here,'stub.mjs'),scenario,cwd],{cwd,stdio:['pipe','pipe','pipe']});
    let stderr=''; child.stderr.on('data',d=>stderr+=d);
    t.after(async()=>{
      if(child.exitCode===null&&child.signalCode===null){child.kill();await new Promise(r=>child.once('exit',r));}
      fs.rmSync(cwd,{recursive:true,force:true});
    });
    let seq=0, pending=new Map();
    const lines=readline.createInterface({input:child.stdout});
    lines.on('line',line=>{const m=JSON.parse(line);pending.get(m.id)?.(m);pending.delete(m.id);});
    const rpc=(method,params={})=>new Promise((resolve,reject)=>{
      const id=++seq,timer=setTimeout(()=>reject(new Error('RPC timeout '+method+' '+stderr)),3000);
      pending.set(id,m=>{clearTimeout(timer);resolve(m)});
      child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    });
    assert.ok((await rpc('initialize')).result);
    assert.equal((await rpc('tools/list')).result.tools[0].name,'read');
    assert.ok((await rpc('tools/call',{name:'read',arguments:{}})).result);
    const second=await rpc('tools/call',{name:'read',arguments:{}});
    assert.equal(Boolean(second.error),scenario==='revoke');
    if(scenario==='revoke') assert.match(second.error.message,/revocation/);
    const dispatches=fs.readFileSync(path.join(cwd,'dispatches.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(dispatches.length,scenario==='revoke'?1:2);
  });
}
