// Diagnostic view only. Keep complete original schemas for contract comparison.
import {readFileSync,createReadStream,writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {canonicalJson as canon} from '../../../product/src/hash.js';
const mapKeys=new Set(['properties','patternProperties','definitions','$defs','dependentSchemas']);
const arrayKeys=new Set(['allOf','anyOf','oneOf','prefixItems']);
const subKeys=new Set(['items','additionalItems','additionalProperties','unevaluatedItems',
  'unevaluatedProperties','contains','propertyNames','not','if','then','else','contentSchema']);
const docs=['title','description','examples','$comment'];
const keys=new Set([...mapKeys,...arrayKeys,...subKeys,...docs,'type','default','required',
  '$ref','$id','$schema','enum','const','format','pattern','minimum','maximum','maxLength','minLength',
  'maxItems','minItems','maxProperties','minProperties','multipleOf','exclusiveMinimum','exclusiveMaximum',
  'deprecated','readOnly','writeOnly','uniqueItems','nullable','discriminator']);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const eq=(a,b)=>a===b || (a!==undefined && b!==undefined && canon(a)===canon(b));
function inspect(a,b,out){
  if(eq(a,b))return;
  if(!object(a)||!object(b)){out.add('root');return;}
  for(const k of new Set([...Object.keys(a),...Object.keys(b)])){
    const hasA=Object.hasOwn(a,k),hasB=Object.hasOwn(b,k);
    if(!hasA||!hasB){out.add((hasA?'-':'+')+(keys.has(k)?k:'other'));continue;}
    const v=a[k],w=b[k];
    if(eq(v,w))continue;
    if(mapKeys.has(k)&&object(v)&&object(w)){
      if(!eq(Object.keys(v).sort(),Object.keys(w).sort()))out.add('~'+k);
      for(const name of Object.keys(v))if(Object.hasOwn(w,name))inspect(v[name],w[name],out);
    }else if((arrayKeys.has(k)||k==='items')&&Array.isArray(v)&&Array.isArray(w)){
      if(v.length!==w.length)out.add('~'+k);
      else v.forEach((value,i)=>inspect(value,w[i],out));
    }else if(subKeys.has(k)&&object(v)&&object(w))inspect(v,w,out);
    else out.add('~'+(keys.has(k)?k:'other'));
  }
}
export function shape(a,b){
  const flags=new Set();
  inspect(a,b,flags);
  const fields=[...flags].sort();
  if(!fields.length&&!eq(a,b))throw Error('unrepresented change');
  return {fields,docOnly:fields.length>0&&fields.every(k=>docs.includes(k.slice(1)))};
}
function study(a,b){
  const left=new Map(a.map(x=>[x.name,x])), right=new Map(b.map(x=>[x.name,x]));
  let added=0,removed=0,description=0,modified=0,nonDoc=0;
  const inputs=[],outputs=[];
  for(const [name,y] of right){
    const x=left.get(name);
    if(!x){added++;continue;}
    const desc=(x.description??'')!==(y.description??'');
    if(desc)description++;
    const input=shape(x.inputSchema,y.inputSchema),output=shape(x.outputSchema??null,y.outputSchema??null);
    if(input.fields.length)inputs.push(input);
    if(output.fields.length)outputs.push(output);
    if(desc||input.fields.length||output.fields.length)modified++;
    if((input.fields.length&&!input.docOnly)||(output.fields.length&&!output.docOnly))nonDoc++;
  }
  for(const name of left.keys())if(!right.has(name))removed++;
  const simplify=a=>({count:a.length,doc:a.filter(x=>x.docOnly).length,keywords:[...new Set(a.flatMap(x=>x.fields))].sort()});
  return {added,removed,description,modified,nonDoc,input:simplify(inputs),output:simplify(outputs)};
}
async function main(){
  const rows=Array.from({length:3},(_,i)=>JSON.parse(readFileSync(new URL('./edges-'+i+'.json',import.meta.url)))).flat();
  const needed=new Set(rows.flatMap(r=>r.slice(3)));
  const byHash=new Map();
  for await (const line of createInterface({input:createReadStream('selected-20.jsonl'),crlfDelay:Infinity})){
    const x=JSON.parse(line);
    if(needed.has(x.digest))byHash.set(x.digest,JSON.parse(x.toolsJson));
  }
  if(needed.size!==byHash.size||rows.length!==1129)throw Error('incomplete replay');
  const output=rows.map(([id,left,right,a,b])=>({id,left,right,...study(byHash.get(a),byHash.get(b))}));
  writeFileSync('shapes.json',JSON.stringify(output)+'\n');
}
if(process.argv[1]===fileURLToPath(import.meta.url))await main();
