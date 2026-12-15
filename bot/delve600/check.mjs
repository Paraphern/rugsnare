// Independent reduced model of the six input shapes in apps/mcp/src/tools.ts
// at iangoodnight/delve-moar@95be5453a75a1a1043089013533c16dc9baebcca.
// Synthetic mutations only. No upstream handlers or remote services.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'
import {compareExamples} from 'rugsnare/src/impact.js'
import assert from 'node:assert/strict'
const server=new McpServer({name:'fixture',version:'1'})
const edition=z.enum(['2014','2024']).optional()
const str=z.string().optional(), cr=z.number().min(0).optional()
const lvl=z.number().int().min(0).max(9).optional()
const shared={query:str,edition,limit:z.number().int().min(1).max(100).optional(),offset:z.number().int().min(0).optional()}
const examples=[]
for(const [kind,extra] of Object.entries({monster:{type:str,crMin:cr,crMax:cr},spell:{school:str,levelMin:lvl,levelMax:lvl},item:{category:str,rarity:str}})){
  const search='search_'+kind+'s', get='get_'+kind
  const never=()=>{throw Error('discovery only')}
  server.registerTool(search,{inputSchema:{...shared,...extra}},never)
  server.registerTool(get,{inputSchema:{slug:z.string(),edition}},never)
  for(const [tool,args] of [[search,{}],[search,{limit:100}],[get,{slug:'test',edition:'2024'}]])
    examples.push({id:String(examples.length),tool,arguments:args})
}
const [a,b]=InMemoryTransport.createLinkedPair()
const client=new Client({name:'probe',version:'1'})
await server.connect(a)
await client.connect(b)
const base=await client.listTools()
await client.close()
await server.close()
assert.equal(base.tools.length,6)
for(const t of base.tools)if(t.name.startsWith('search_'))t.inputSchema.properties.limit.default=20 // simulated metadata, not emitted by source
for(const [label,change,expected] of [
  ['unchanged',()=>{},0],
  ['optional input',s=>{s.properties.extra={type:'string'}},0],
  ['limit 100 to 99',s=>{s.properties.limit.maximum=99},3],
  ['limit required',s=>{s.required=['limit']},3],
  ['limit default 20 to 10',s=>{s.properties.limit.default=10},0],
  ['restored',()=>{},0]
]){
  const candidate=structuredClone(base)
  for(const t of candidate.tools)if(t.name.startsWith('search_'))change(t.inputSchema)
  const rows=compareExamples(base,candidate,examples)
  const bad=rows.filter(r=>r.status==='breaking')
  console.log(label,bad.length,'/',rows.length,bad.map(x=>x.tool).join(','))
  assert.equal(rows.length,9)
  assert.equal(rows.filter(r=>r.status==='unknown').length,0)
  assert.equal(bad.length,expected)
}
