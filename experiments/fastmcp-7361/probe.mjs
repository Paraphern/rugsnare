// Local regression probe for PrefectHQ/fastmcp #7361 (original report by wufei-png).
// Node 24, empty directory, npm i --ignore-scripts @prefecthq/fastmcp-ts@1.18.2 @modelcontextprotocol/client@2.4.0 @modelcontextprotocol/server@2.4.0 zod@4.6.7 rugsnare@1.7.2
import { FastMCP, ToolResult } from '@prefecthq/fastmcp-ts/server'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { compareExamples } from 'rugsnare/src/impact.js'
import { z } from 'zod'
import assert from 'node:assert/strict'
const rows = [
  ['count',z.number(),7], ['greet',z.string(),'hi'], ['numbers',z.array(z.number()),[1,2]],
  ['zero',z.number(),0], ['empty',z.string(),''], ['flag',z.boolean(),false],
  ['box',z.object({n:z.number()}),{n:7}]
]
async function run(wrap) {
  const app = new FastMCP({name:'local'})
  for(const [name,schema,value] of rows){
    const boxed = wrap && name!=='box'
    app.tool({name,...(boxed?{outputSchema:before.tools.find(t=>t.name===name).outputSchema}:{output:schema})},()=>boxed?new ToolResult({content:[{type:"text",text:Array.isArray(value)?JSON.stringify(value):String(value)}],structuredContent:{result:schema.parse(value)}}):value)
  }
  await app.run({transport:'http',host:'127.0.0.1',port:0})
  const {port,path}=app.address
  const client=new Client({name:'probe',version:'1'})
  try{
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+port+path)))
    const pre=await client.callTool({name:'count'})
    console.log('wrap',wrap,client.getNegotiatedProtocolVersion(),'pre-list count',pre.structuredContent)
    const {tools}=await client.listTools()
    console.log("count schema",JSON.stringify(tools.find(t=>t.name==="count").outputSchema))
    const samples=[]
    for(const [name,,value] of rows){
      try{
        const r=await client.callTool({name})
        assert.ok(!r.isError,JSON.stringify(r.content))
        assert.deepEqual(r.structuredContent,wrap&&name!=='box'?{result:value}:value)
        samples.push({id:name,tool:name,response:r.structuredContent})
      }catch(e){
        if(wrap||name==='box'||!e.message.includes('did not return structured content'))throw e
        console.log(name,'missing structured content')
      }
    }
    console.log('post-list successful',samples.length,'/',rows.length)
    return {tools,samples}
  }finally{await client.close();await app.close()}
}
const before=await run(false)
const after=await run(true)
for(const [label,a,b] of [['original to wrapped',before,after],['wrapped control',after,after]]){
  assert.deepEqual(before.tools,after.tools)
  const checks=compareExamples(a,b,after.samples)
  console.log(label,checks.map(c=>c.id+'='+c.status).join(' '))
}

const wrong=after.samples.map(({id,tool,response})=>({id,tool,response:tool==='box'?response:{value:response.result}}))
console.log('wrong-key control',compareExamples(before,after,wrong).map(x=>x.previous))
