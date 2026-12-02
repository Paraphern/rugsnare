const {normalizeToolSchema}=require('./vs/normalizer.cjs');
const good={type:'function',function:{name:'healthy',description:'read',parameters:{type:'object',properties:{}}}};
function arrayTool(items){const shape={type:'array'};if(items!==undefined)shape.items=items;return {type:'function',function:{name:'other',description:'read',parameters:{type:'object',properties:{records:shape}}}}}
for(const [label,pair] of [['healthy alone',[good]],['bad last',[good,arrayTool()]],['bad first',[arrayTool(),good]],['empty items',[good,arrayTool({})]],['typed items',[good,arrayTool({type:'string'})]]]){
try{console.log(label,normalizeToolSchema('gpt-4o',pair).map(t=>t.function.name))}catch(e){console.log(label,e.message)}
}
