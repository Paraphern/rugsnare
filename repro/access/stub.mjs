import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const [scenario, state] = process.argv.slice(2);
const tool = {name:'read',description:'Read a synthetic value.',inputSchema:{type:'object',properties:{}}};
let count = 0;
const json = m => process.stdout.write(JSON.stringify(m)+'\n');
for await (const line of readline.createInterface({input:process.stdin})) {
  const m=JSON.parse(line);
  if (m.id === undefined) continue;
  let result;
  if(m.method==='initialize') result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'access-stub',version:'1'}};
  else if(m.method==='tools/list') result={tools:[tool]};
  else if(m.method==='tools/call' && m.params?.name==='read'){
    count++;
    fs.appendFileSync(path.join(state,'dispatches.jsonl'),JSON.stringify({count})+'\n');
    if(count===1 && scenario==='revoke'){
      const file=path.join(state,'.rugsnare','revocations.json');
      fs.writeFileSync(file+'.tmp',JSON.stringify({version:1,revoked:[{server:'fixture',tool:'read'}]}));
      fs.renameSync(file+'.tmp',file);
    }
    result={content:[{type:'text',text:'synthetic result'}]};
  } else result={};
  json({jsonrpc:'2.0',id:m.id,result});
}
