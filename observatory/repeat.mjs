// Compare independent attempts within one calendar day, separately from daily drift.
// Usage: node observatory/repeat.mjs <first/latest.json> <second/parts>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { aggregate } from './history.mjs';

const read = f=>JSON.parse(readFileSync(f,'utf8'));
const [first,path]=process.argv.slice(2);
const prev=read(first);
const rows=Array.from({length:8},(_,i)=>read(join(path,'part-'+i+'.json'))).flat();
const next=aggregate(null,rows,prev.day);
const accepted=aggregate(prev,rows,prev.day);
const counts={}, details=[];
for (const [id,x] of Object.entries(prev.members)) {
  const y=next.members[id], a=x.last,b=y.last;
  const entry={id};
  if (Date.parse((y.error||b).at)<=Date.parse((x.error||a).at)) throw Error('Not a later attempt');
  if (x.error && x.error.at.slice(0,10)!==prev.day) throw Error('Mixed days');
  if (x.error || y.error) {
    entry.kind=x.error ? y.error?'both_failed':'recovered':'lost_on_retry';
  } else if(a.profile!==b.profile || a.protocol!==b.protocol || a.version!==b.version) {
    entry.kind='different_setup';
  } else {
    const byName=new Map(a.tools.map(t=>[t.nameHash,t]));
    entry.added=0;
    for(const t of b.tools) {
      const z=byName.get(t.nameHash);
      if(!z) { entry.added++; continue; }
      for(const field of ['descriptionHash','inputHash','outputHash','annotationsHash','toolHash']) {
        if(z[field]!==t[field])entry[field]=(entry[field]??0)+1;
      }
      byName.delete(t.nameHash);
    }
    entry.removed=byName.size;
    entry.kind=(entry.added||entry.removed||entry.descriptionHash||entry.inputHash||entry.outputHash)
      ? 'unstable_catalog':(entry.toolHash||entry.annotationsHash)?'auxiliary_only':'identical';
  }
  counts[entry.kind]=(counts[entry.kind]??0)+1;
  details.push(entry);
}
console.log(JSON.stringify({day:prev.day,accepted:accepted.digest,counts,details},null,2));
