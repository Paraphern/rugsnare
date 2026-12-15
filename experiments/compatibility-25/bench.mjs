import {readFileSync} from 'node:fs'
import {generateExamples,compareExamples} from '../../product/src/impact.js'
import {schemaHash} from '../../product/src/hash.js'
import assert from 'node:assert/strict'
const get=file=>{
 const servers=Object.values(JSON.parse(readFileSync('../../audits/drift-watch/pins/'+file)).servers)
 assert.equal(servers.length,1)
 assert(servers[0].scannedAgainst.endsWith('@'+file.split('@')[1].slice(0,-5)),file)
 return {tools:Object.entries(servers[0].tools).map(([name,t])=>({name,inputSchema:t.inputSchema}))}
}
for(const [a,b] of JSON.parse(readFileSync('pairs.json'))){
 const base=get(a),head=get(b), lookup=new Map(head.tools.map(t=>[t.name,t]))
 const {examples,uncovered}=generateExamples(base)
 const run=s=>examples.length?compareExamples(base,s,examples):[]
 assert(run(base).every(r=>r.status==='compatible'))
 const results=run(head)
 const changed=base.tools.filter(t=>lookup.has(t.name)&&schemaHash(t)!==schemaHash(lookup.get(t.name)))
 console.log(JSON.stringify({a,b,base:base.tools.length,head:head.tools.length,changed:changed.length,
 removed:base.tools.filter(t=>!lookup.has(t.name)).length,uncovered:uncovered.length,
 samples:results.map((r,i)=>[r.tool,examples[i].arguments,r.current])}))
}
