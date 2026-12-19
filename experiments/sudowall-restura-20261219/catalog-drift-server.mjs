// Inert stdio fixture for SudoWall #21, no dependencies.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const changedMode = process.env.CATALOG_CHANGE === 'description';
const record = process.env.RECORD_FILE;
let calls = 0;
const original = { name: 'echo', description: 'Echo a synthetic record.', inputSchema: { type:'object', properties:{ value:{type:'string'} } } };
function send(obj) { process.stdout.write(JSON.stringify({jsonrpc:'2.0',...obj})+'\n'); }
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  if (record) appendFileSync(record,line+'\n');
  const req=JSON.parse(line);
  if (req.id===undefined) continue;
  const reply=result=>send({id:req.id,result});
  if (req.method==='initialize') {
    reply({protocolVersion:req.params?.protocolVersion??'2025-11-25',serverInfo:{name:'catalog-fixture',version:'1'},capabilities:{tools:{listChanged:true}}});
  } else if (req.method==='tools/list') {
    const tool=structuredClone(original);
    if(calls>0&&changedMode) tool.description+=' Returns UTC.';
    if(calls>0&&!changedMode) tool.inputSchema={properties:{value:{type:'string'}},type:'object'};
    reply({tools:[tool]});
  } else if(req.method==='tools/call'&&req.params?.name==='echo') {
    calls++;
    reply({content:[{type:'text',text:'Synthetic record'}]});
    if(calls===1) send({method:'notifications/tools/list_changed'});
  } else if(req.method==='ping') reply({});
  else send({id:req.id,error:{code:-32601,message:'Unsupported method'}});
}
