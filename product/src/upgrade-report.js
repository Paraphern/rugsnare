// Display-only comparison of local artifacts. Never dispatch, change a pin or infer authorization.
import { isDeepStrictEqual as same } from 'node:util';
import { validToolPage } from './tool-pages.js';
import { archiveGroups } from './archive-groups.js';
import { compareExamples } from './impact.js';
import { contractDetails } from './contract-details.js';

const own = (o,k) => Object.hasOwn(o,k);
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 2048;
const check = (v,m) => {if(!v) throw new Error(m);};
const idFields = ['source','scope','profile','protocol'];
const fields = ['description','inputSchema','outputSchema'];
const token = s => String(s).replaceAll('~','~0').replaceAll('/','~1');
const hex = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
function timelineStamp(x) {
  check(typeof x==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(x) &&
    Number.isFinite(Date.parse(x)) && new Date(x).toISOString()===x.replace(/(\d\d)Z$/,(m,v)=>x.includes('.')?m:v+'.000Z'),'Invalid UTC timestamp');
  return Date.parse(x);
}
function bounded(x,archive=false) {
  const todo=[[x,0]];
  let left=500000;
  while(todo.length){
    const [v,d]=todo.pop();
    check(--left>=0 && d<=64,'Review exceeds size or depth limit');
    if(archive && v!==null && typeof v!=='object' && typeof v!=='boolean' && typeof v!=='string'){
      check(Number.isFinite(v),'Archive requires finite JSON values');
    }
    if(v && typeof v==='object'){
      if(archive){
        if(Array.isArray(v)){
          const keys=Object.keys(v);
          check(keys.length===v.length && keys.every((k,i)=>k===String(i)),'Archive requires dense JSON arrays');
        }else{
          check(Object.getPrototypeOf(v)===Object.prototype,'Archive requires plain JSON records');
        }
      }
      const children=Object.values(v);
      check(children.length+todo.length<=left,'Too many nested entries');
      for(const child of children) todo.push([child,d+1]);
    }
  }
}
function catalog(s,hashed,copies) {
  // Archives require a positive observation even for a zero-length list.
  if(copies)check(record(s) && own(s,'tools') && own(s,'complete') && validToolPage(s) &&
    (!own(s,'status') || s.status==='ok') && !own(s,'error') && !s.isError &&
    s.ok!==false && !s.failed && !s.partial && !s.truncated && !s.hasMore, 'Require a successful complete archive observation');
  check(record(s) && s.complete===true && s.nextCursor==null && Array.isArray(s.tools) &&
    (copies || s.tools.length>0) && s.tools.length<=10000,
    copies?'Require explicit complete archive snapshots without a cursor':'Require explicit complete, nonempty snapshots without a cursor');
  const list=new Map();
  for(const t of s.tools) {
    check(record(t),'Invalid descriptor');
    const key=hashed?t.nameHash:t.name;
    check((hashed?hex(key):text(key))&&(copies||!list.has(key)),'Missing or duplicate tool identity');
    if(hashed) {
      check(Object.keys(t).length===4&&['descriptionHash','inputHash','outputHash'].every(k=>hex(t[k])),'Invalid field digest');
    }else{
      check(record(t.inputSchema) && (!own(t,'outputSchema')||record(t.outputSchema)) &&
        (!own(t,'description')||typeof t.description==='string'),'Invalid tool fields');
    }
    if(copies && list.has(key)){
      if(!copies.has(key))copies.set(key,[list.get(key)]);
      copies.get(key).push(t);
    }else list.set(key,t);
  }
  return list;
}
function extras(t) {
  return Object.fromEntries(Object.entries(t).filter(([k])=>k!=='name'&&!fields.includes(k)));
}
function different(a,b,k) {return own(a,k)!==own(b,k) || !same(a[k],b[k]);}
function literalState(o,k) {
  return !own(o,k)?'absent':o[k]===null?'null':Array.isArray(o[k])?'array':typeof o[k];
}
// Values are never returned, including examples, descriptions or former defaults.
function changes(old,next,path,out,budget){
  if(same(old,next))return;
  const object=record(old)&&record(next);
  const array=Array.isArray(old)&&Array.isArray(next);
  if(!object&&!array)return;
  for(const k of new Set([...Object.keys(old),...Object.keys(next)])){
    if(!different(old,next,k))continue;
    const here=path+'/'+token(k);
    if(own(old,k)&&own(next,k)&&
       ((record(old[k])&&record(next[k]))||(Array.isArray(old[k])&&Array.isArray(next[k])))&&
       (/\/(properties|patternProperties|dependentSchemas|definitions|\$defs)$/.test(path) || !['default','examples','const','enum','required'].includes(k))){
      changes(old[k],next[k],here,out,budget);
    }else{
      if(out.length>=128||budget.left<=0||here.length>4096){budget.truncated=true;return;}
      budget.left--;
      out.push({path:here,operation:!own(old,k)?'added':!own(next,k)?'removed':'modified',
        before:literalState(old,k),after:literalState(next,k)});
    }
  }
}
// A single schema diagnostic is independent of panel eligibility. No event counts.
export function inspectSchema(before,after,field='inputSchema'){
  check(['inputSchema','outputSchema'].includes(field)&&record(before)&&record(after),'Expected two schemas');
  bounded([before,after]);
  const details=[],budget={left:128,truncated:false};
  changes(before,after,'/'+field,details,budget);
  return {details,truncated:budget.truncated};
}
export function upgradeReport(pair,options) {
  return compare(pair,options,false);
}
// Archive mode is an explicit API, never a flag taken from an input file.
export function archiveReport(pair,options) {
  return compare(pair,options,true);
}
function compare(pair,{full=false,minHidden=1,indexed=false}={},archive) {
  check(Number.isSafeInteger(minHidden)&&minHidden>0,'Invalid folding threshold');
  bounded(pair,archive);
  check(record(pair),'Provide a pair of snapshots');
  const {before,after,examples=[]}=pair;
  const hashed=pair.mode==='hashes';
  check(hashed||pair.mode==='descriptors','Choose descriptors or hashes mode');
  check(Array.isArray(examples)&&examples.length<=20000&&(!hashed||!examples.length),'Examples require local descriptors');
  if(archive)check(!examples.length,'Archive comparisons do not evaluate examples');
  const copies=archive?[new Map(),new Map()]:null;
  const a=catalog(before,hashed,copies?.[0]), b=catalog(after,hashed,copies?.[1]);
  for(const k of idFields)check(text(before[k])&&text(after[k]),'Missing comparison context');
  if(own(before,'at')||own(after,'at'))check(timelineStamp(before.at)<timelineStamp(after.at),'Non-increasing dates');
  const boundaries=idFields.filter(k=>before[k]!==after[k]);
  const result={format:'rugsnare.upgrade-review/1',mode:pair.mode,authorization:'not_evaluated',
    boundaries,comparability:boundaries.length?'boundary':'matched',impact:'not_measured',sampleResults:[]};
  if(archive){
    result.format='rugsnare.archive-review/1';
    result.duplicates=[];
    result.definitionComparison=null;
  }
  if(boundaries.length)return {...result,summary:null,rows:[]};
  if(archive){
    result.catalogs={beforeCount:before.tools.length,afterCount:after.tools.length};
    const inputs=indexed===true?[before.tools,after.tools]:null;
    const {duplicates,definitionComparison}=archiveGroups(a,b,copies,hashed,fields,inputs);
    result.duplicates=duplicates;
    result.definitionComparison=definitionComparison;
    if(duplicates.some(g=>g.conflict))result.comparability='partial';
  }
  let meta='unknown';
  if(hashed) {
    for(const s of [before,after])if(s.extrasDigest!=null)check(hex(s.extrasDigest),'Invalid extras digest');
    if(before.extrasDigest&&after.extrasDigest)meta=before.extrasDigest===after.extrasDigest?'same':'changed';
  } else if(before.extrasComplete===true&&after.extrasComplete===true){
    const map=m=>new Map([...m].map(([n,t])=>[n,extras(t)]).filter(([,e])=>Object.keys(e).length));
    meta=same(map(a),map(b))?'same':'changed';
  }
  if(result.comparability==='partial')meta='unknown';
  const impact=new Map();
  if(examples.length) {
    for(const x of examples)check(record(x)&&text(x.id)&&(a.has(x.tool)||b.has(x.tool)),'Unknown tool in example');
    result.sampleResults=compareExamples(before,after,examples);
    result.impact='examples_only';
    for(const obs of result.sampleResults){
      const arr=impact.get(obs.tool)??[];
      arr.push(obs.status);
      impact.set(obs.tool,arr);
    }
  }
  const summary={total:0,added:0,removed:0,modified:0,affected:0,metadataOnly:0,hidden:0,visible:0};
  if(archive){
    summary.conflictGroups=result.duplicates.filter(g=>g.conflict).length;
    summary.duplicateGroups=result.duplicates.length;
    summary.changedGroups=result.duplicates.filter(g=>g.occurrencesChanged).length;
    summary.countChanges=result.duplicates.filter(g=>g.beforeCount!==g.afterCount).length;
  }
  const rows=[];
  const budget={left:4096,truncated:false};
  for(const name of new Set([...a.keys(),...b.keys()])){
    const x=a.get(name),y=b.get(name);
    const delta=[];
    if(x&&y)for(const [i,k] of fields.entries()){
      const key=hashed?['descriptionHash','inputHash','outputHash'][i]:k;
      if(different(x,y,key))delta.push(k);
    }
    const metaDiff=!!(x&&y&&!hashed&&!same(extras(x),extras(y)));
    const kind=!x?'added':!y?'removed':delta.length?'modified':metaDiff?'metadataOnly':'same';
    summary.total++;
    if(kind!=='same')summary[kind]++;
    const samples=impact.get(name)??[];
    if(kind==='same'&&!full&&meta==='same'&&!samples.length&&!copies?.[0].has(name)&&!copies?.[1].has(name)){summary.hidden++;continue;}
    const details=[];
    budget.truncated=false;
    if(!hashed)for(const k of delta.filter(k=>k!=='description')){
      if(!own(x,k)||!own(y,k)){
        details.push({path:'/'+k,operation:own(x,k)?'removed':'added',before:literalState(x,k),after:literalState(y,k)});
      }else changes(x[k],y[k],'/'+k,details,budget);
    }
    const diagnostic = !hashed && x && y && kind!=='same'
      ? {contractDetails:contractDetails(x,y,{beforeExtrasComplete:before.extrasComplete,afterExtrasComplete:after.extrasComplete})} : {};
    rows.push({[hashed?'nameHash':'name']:name,kind,fields:delta,metadataDifference:metaDiff?true:hashed?null:false,...diagnostic,
      details:hashed?null:details,truncated:budget.truncated,samples:samples.length,breakingExamples:samples.filter(x=>x==='breaking').length});
  }
  if(!full && summary.hidden>0 && summary.hidden<minHidden)return compare(pair,{full:true,indexed},archive);
  summary.affected=summary.added+summary.removed+summary.modified;
  summary.visible=rows.length;
  if(archive)summary.observedChange=!!(summary.affected || summary.metadataOnly || summary.changedGroups || meta==='changed');
  return {...result,metadata:meta,summary,rows};
}
