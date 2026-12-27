// Compare independent attempts within one calendar day, separately from daily drift.
// Usage: node observatory/repeat.mjs <first/latest.json> <second/parts>
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { aggregate } from './history.mjs';

export function compareAttempts(id,x,y) {
  const a=x.last,b=y.last,entry={id};
  if (x.error || y.error) {
    entry.kind=x.error ? y.error?'both_failed':'recovered':'lost_on_retry';
  } else if(a.profile!==b.profile || a.protocol!==b.protocol) {
    entry.kind='different_setup';
  } else {
    entry.previousVersion=a.version;
    entry.currentVersion=b.version;
    entry.beforeCount=a.tools.length;
    entry.afterCount=b.tools.length;
    entry.fieldsChanged=[];
    const byName=new Map(a.tools.map(t=>[t.nameHash,t]));
    entry.added=0;
    for(const t of b.tools) {
      const z=byName.get(t.nameHash);
      if(!z) { entry.added++; continue; }
      const fields=[];
      for(const field of ['descriptionHash','inputHash','outputHash','annotationsHash','toolHash']) {
        if(z[field]!==t[field]) {
          fields.push(field);
          entry[field]=(entry[field]??0)+1;
        }
      }
      if(fields.length)entry.fieldsChanged.push({nameHash:t.nameHash,fields});
      byName.delete(t.nameHash);
    }
    entry.removed=byName.size;
    const changed=!!(entry.added||entry.removed||entry.descriptionHash||entry.inputHash||entry.outputHash);
    entry.kind=a.version!==b.version ? changed?'release_catalog_change':'release_same_catalog'
      : changed?'unstable_catalog':(entry.toolHash||entry.annotationsHash)?'auxiliary_only':'identical';
  }
  return entry;
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const read = f=>JSON.parse(readFileSync(f,'utf8'));
  const [first,path]=process.argv.slice(2);
  const prev=read(first);
  const rows=Array.from({length:8},(_,i)=>read(join(path,'part-'+i+'.json'))).flat();
  const next=aggregate(null,rows,prev.day);
  const accepted=aggregate(prev,rows,prev.day);
  const counts={}, details=[];
  for (const [id,y] of Object.entries(next.members)) {
    const x=prev.members[id];
    if(!x) {
      details.push({id,kind:'enrolled'});
      counts.enrolled=(counts.enrolled??0)+1;
      continue;
    }
    const a=x.last,b=y.last;
    if (Date.parse((y.error||b).at)<=Date.parse((x.error||a).at)) throw Error('Not a later attempt');
    if (x.error && x.error.at.slice(0,10)!==prev.day) throw Error('Mixed days');
    const entry=compareAttempts(id,x,y);
    details.push(entry);
    counts[entry.kind]=(counts[entry.kind]??0)+1;
  }
  console.log(JSON.stringify({day:prev.day,accepted:accepted.digest,counts,details},null,2));
}
