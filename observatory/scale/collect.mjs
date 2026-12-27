import {collectPair} from '../run.mjs';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const commands=[[],['mcp'],['stdio'],['mcp','serve'],['serve'],['--stdio'],['start','--transport','stdio'],
  ['--transport','stdio'],['--transport=stdio'],['serve','--stdio'],['serve','--transport','stdio'],
  ['mcp','--stdio'],['mcp','stdio'],['mcp','--transport','stdio'],['mcp','--transport=stdio'],['--read-only']];
export function launch({id,name,kind,bin,args}){
  if(![id,name,kind,bin].every(x=>typeof x==='string'&&!/[\r\n]/.test(x)) ||
      !/^(?:B\d{3}|Q\d{4})$/.test(id) || name.length>199 ||
      !((kind==='npm'&&/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name)) ||
      (kind==='pypi'&&/^[a-z0-9][a-z0-9._-]*$/.test(name))) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(bin) ||
      !commands.some(c=>JSON.stringify(c)===JSON.stringify(args))) throw Error('Invalid local profile');
  return {id,name,kind,bin,args};
}

export const sha=buf=>createHash('sha256').update(buf).digest('hex');
export function roster() {
  const members=Array.from({length:6},(_,i)=>JSON.parse(readFileSync(new URL('./members-'+i+'.json',import.meta.url)))).flat();
  if (members.length!==1200 || members.some((m,i)=>launch(m).id!=='Q'+String(i+1).padStart(4,'0')) ||
     new Set(members.map(m=>m.name.replace(/[-_.]+/g,'-'))).size!==members.length) throw Error('Invalid roster');
  return members;
}
export async function collect(index) {
  if(!/^(?:[0-9]|[12]\d)$/.test(index)) throw Error('Invalid shard');
  const list=roster().filter((_,i)=>i%30===Number(index)).map(launch);
  const pairs=Array(list.length);
  let i=0;
  async function worker(){
    while(i<list.length){
      const j=i++, m=list[j];
      pairs[j]={key:sha(JSON.stringify(m)),...await collectPair(m)};
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  mkdirSync('out',{recursive:true});
  writeFileSync('out/batch-'+index+'.json',JSON.stringify(pairs)+'\n');
}
if (process.argv[1]===fileURLToPath(import.meta.url)) await collect(process.argv[2]);
