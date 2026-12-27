import {members as core,profile} from '../contract.mjs';
import {titleFree} from './titles.mjs';
import {collectPair} from '../run.mjs';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const commands=[[],['mcp'],['stdio'],['mcp','serve'],['serve'],['--stdio'],['start','--transport','stdio'],
  ['--transport','stdio'],['--transport=stdio'],['serve','--stdio'],['serve','--transport','stdio'],
  ['mcp','--stdio'],['mcp','stdio'],['mcp','--transport','stdio'],['mcp','--transport=stdio'],['--read-only']];
export function launch({id,sample,name,kind,bin,args}){
  id=sample??id; // Keep original launch identity and profile across enrolment.
  if(![id,name,kind,bin].every(x=>typeof x==='string'&&!/[\r\n]/.test(x)) ||
      !/^(?:B\d{3}|Q\d{4})$/.test(id) || name.length>199 ||
      !((kind==='npm'&&/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name)) ||
      (kind==='pypi'&&/^[a-z0-9][a-z0-9._-]*$/.test(name))) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(bin) ||
      !commands.some(c=>JSON.stringify(c)===JSON.stringify(args))) throw Error('Invalid local profile');
  return {id,name,kind,bin,args};
}

export const sha=buf=>createHash('sha256').update(buf).digest('hex');
export const keyFor=m=>sha(JSON.stringify(launch(m)));
export const profileFor=m=>profile(launch(m),m.kind==='npm'?'node:24-bookworm-slim':'python:3.12-slim-bookworm');
const norm=x=>x.toLowerCase().replace(/[-_.]+/g,'-');
export function validate(members) {
  const keys=new Set(core.map(m=>norm(m.name)));
  const samples=new Set(), repos=new Set();
  if (members.length!==900) throw Error('Wrong panel size');
  for(const [i,m] of members.entries()){
    if(m.id!=='B'+String(i+1).padStart(3,'0') || typeof m.repo!=='string' ||
      !/^[a-z0-9._-]+\/[a-z0-9._-]+$/.test(m.repo) || !/^[a-z][a-z-]{1,39}$/.test(m.sector) ||
      !Number.isSafeInteger(m.stars)||m.stars<0||!/^[A-Z]\d{4}$/.test(m.sample)||!m.sample.startsWith('Q')||
      keys.has(norm(m.name))||repos.has(m.repo)||samples.has(m.sample)) throw Error('Roster mismatch');
    launch(m);
    keys.add(norm(m.name)); repos.add(m.repo); samples.add(m.sample);
  }
  return members;
}
export function roster() {
  const members=Array.from({length:6},(_,i)=>JSON.parse(readFileSync(new URL('./members-'+i+'.json',import.meta.url)))).flat();
  return validate(members);
}
export async function collect(index) {
  if(!/^(?:[0-9]|[12]\d)$/.test(index)) throw Error('Invalid shard');
  const list=roster().filter((_,i)=>i%30===Number(index)).map(launch);
  const pairs=Array(list.length);
  let i=0;
  async function worker(){
    while(i<list.length){
      const j=i++, m=list[j];
      let titleFreeV1=null;
      const pair=await collectPair(m,true,tools=>{titleFreeV1=titleFree(tools);});
      pairs[j]={key:keyFor(m),...pair,titleFreeV1};
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  mkdirSync('out',{recursive:true});
  writeFileSync('out/batch-'+index+'.json',JSON.stringify(pairs)+'\n');
}
if (process.argv[1]===fileURLToPath(import.meta.url)) await collect(process.argv[2]);
