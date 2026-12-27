// Read inert JSON only and use the exact same field projection as the direct panel.
import {project} from '../../contract.mjs';
import {createReadStream,createWriteStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
const day=process.argv[2];
if(!['20','21'].includes(day)) throw Error('Wrong edition');
const rows=createInterface({input:createReadStream('selected-'+day+'.jsonl'),crlfDelay:Infinity});
const out=createWriteStream('archive-'+day+'.jsonl');
let n=0, failed=0;
for await(const line of rows){
  const {digest,toolsJson}=JSON.parse(line);
  if(!/^sha256-[a-zA-Z0-9+/]{43}=$/.test(digest)) throw Error('Invalid digest');
  let tools=null;
  try {
    tools=project(JSON.parse(toolsJson)).map(({nameHash,descriptionHash,inputHash,outputHash})=>
      [nameHash,descriptionHash,inputHash,outputHash]).sort(([a],[b])=>a<b?-1:1);
  } catch {failed++;}
  if(!out.write(JSON.stringify({digest,tools})+'\n'))await once(out,'drain');
  n++;
}
out.end();
await once(out,'finish');
console.log('Projected',n-failed,'unavailable',failed);
