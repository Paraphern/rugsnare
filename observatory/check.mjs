import {members} from './contract.mjs';
import {observe} from './run.mjs';
import {selected} from './profiles.mjs';
import fs from 'node:fs';
const index=Number(process.argv[2]);
const ids=selected.filter((_,i)=>i%8===index);
fs.mkdirSync('trial',{recursive:true});
for(const id of ids) {
  const m=members.find(x=>x.id===id);
  if(!['npm','pypi'].includes(m.kind))throw Error();
  fs.writeFileSync('trial/'+id+'.json',JSON.stringify(await observe(m)));
}
