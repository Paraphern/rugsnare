// An extra, non-authoritative projection. Never change approval or the full hash.
import {createHash} from 'node:crypto';
import {canonicalJson} from '../../product/src/hash.js';
const mapKeys=new Set(['properties','patternProperties','definitions','$defs','dependentSchemas']);
const arrayKeys=new Set(['allOf','anyOf','oneOf','prefixItems']);
const subKeys=new Set(['items','additionalItems','additionalProperties','unevaluatedItems',
  'unevaluatedProperties','contains','propertyNames','not','if','then','else','contentSchema']);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const digest=x=>createHash('sha256').update(canonicalJson(x)).digest('hex');
// Recurse only into known schema positions. Field names, literal objects such
// as const and default, extension data and unsupported positions stay intact.
export function strip(s){
  if(!obj(s))return s;
  const out=Object.create(null);
  for(const [k,v] of Object.entries(s)){
    if(k==='title'&&typeof v==='string')continue;
    if(mapKeys.has(k)&&obj(v))
      out[k]=Object.fromEntries(Object.entries(v).map(([field,y])=>[field,strip(y)]));
    else if((arrayKeys.has(k)||k==='items')&&Array.isArray(v)) out[k]=v.map(strip);
    else if(subKeys.has(k))out[k]=strip(v);
    else out[k]=v;
  }
  return out;
}
export function titleFree(tools){
  return digest(['schema-titles/1',tools.map(t=>[digest(t.name),digest(t.description??''),
    digest(strip(t.inputSchema)),digest(strip(t.outputSchema??null))]).sort(([a],[b])=>a<b?-1:1)]);
}
export function titleEvidence(r,prior,current,observed){
  const read=item=>{
    if(!item||item.columns?.[13]!=='titleFreeV1'||item.row[0]!==r.id||item.row[1]!=='ok')return null;
    const value=item.row[13];
    return typeof value==='string' && /^[a-f0-9]{64}$/.test(value)?value:null;
  };
  r.titleFreeV1=r.status!=='ok'?null:r.at===r.attemptAt?(observed??null):read(current);
  const old=read(prior);
  if(r.kind!=='drift')return 'no_drift_comparison';
  if(r.added||r.removed||r.description)return 'other_fields';
  if(r.gapDays||!old||!r.titleFreeV1)return 'unmeasured';
  return old===r.titleFreeV1?'schema_title_only':'other_schema_change';
}
