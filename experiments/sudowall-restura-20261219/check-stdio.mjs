import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { toolHash } from './package/src/hash.js';
import { pinTool,compareTools } from './package/src/pins.js';
for(const mode of ['description','key-order']){
  const p=spawn(process.execPath,['catalog-drift-server.mjs'],{env:{...process.env,CATALOG_CHANGE:mode},stdio:['pipe','pipe','inherit']});
  const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]();
  const next=async()=>JSON.parse((await lines.next()).value);
  const call=async(id,method,params={})=>{
    p.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    const r=await next(); assert.equal(r.id,id);return r.result;
  };
  try {
    await call(1,'initialize',{protocolVersion:'2025-11-25'});
    const before=(await call(2,'tools/list')).tools;
    await call(3,'tools/call',{name:'echo'});
    assert.equal((await next()).method,'notifications/tools/list_changed');
    const after=(await call(4,'tools/list')).tools;
    const pins={tools:Object.create(null)};
    pinTool(pins,before[0],toolHash(before[0]));
    const [result]=compareTools(pins,after,toolHash);
    assert.equal(result.status,mode==='description'?'DRIFT':'UNCHANGED');
    console.log(mode,result.status,result.driftType??'no change');
  } finally { p.stdin.end(); await once(p,'exit'); }
}
