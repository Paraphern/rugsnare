import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonicalJson, toolHash } from './package/src/hash.js';
import { pinTool, compareTools } from './package/src/pins.js';
import { normalizeMcpToolDescriptor } from './restura-descriptor.ts';

// Synthetic tool; no MCP server, handler or credentials.
const base = {name:'lookup',title:'Lookup',description:'Read an inert record.',
  inputSchema:{type:'object',properties:{'2':{type:'string'},'10':{type:'string'}},additionalProperties:false},
  outputSchema:{type:'object',properties:{value:{type:'string'}}}};
const change = f => {const t=structuredClone(base);f(t);return t;};
const variants = [
 ['unchanged',structuredClone(base),'UNCHANGED',false],
 ['property order only',change(t=>{t.inputSchema={additionalProperties:false,properties:{'10':{type:'string'},'2':{type:'string'}},type:'object'}}),'UNCHANGED',false],
 ['description edit',change(t=>{t.description+=' Return UTC.'}),'DRIFT',true],
 ['required input added',change(t=>{t.inputSchema.required=['2']}),'DRIFT',true],
 ['output schema edit',change(t=>{t.outputSchema.properties.value.type='number'}),'DRIFT',true],
 ['annotation effective change',change(t=>{t.annotations={readOnlyHint:true}}),'DRIFT',true],
 ['explicit default annotation',change(t=>{t.annotations={readOnlyHint:false}}),'UNCHANGED',true],
 ['top-level title edit',change(t=>{t.title='Lookup record'}),'UNCHANGED',true],
];
function fullHash(t){
  const n=normalizeMcpToolDescriptor(t);
  return createHash('sha256').update(canonicalJson(n)).digest('hex');
}
const pin={tools:Object.create(null)};
pinTool(pin,base,toolHash(base));
const rows=[];
for(const [name,tool,status,fullChanged] of variants){
  const [v]=compareTools(pin,[tool],toolHash);
  const c=fullHash(tool)!==fullHash(base);
  assert.equal(v.status,status,name+' RugSnare');
  assert.equal(c,fullChanged,name+' full normalized descriptor');
  rows.push({name,rugsnare:v.status,grade:v.driftType??null,fullDescriptorChanged:c});
}
assert.equal(compareTools(pin,[],toolHash)[0].status,'REMOVED');
assert.equal(compareTools(pin,[{...base,name:'lookup_new'}],toolHash).length,2);
assert.equal(canonicalJson({'2':'b','10':'a'}),'{"10":"a","2":"b"}');
console.log(JSON.stringify({cases:rows,additionalControls:['removed tool','renamed tool','numeric property JCS ordering']},null,2));
