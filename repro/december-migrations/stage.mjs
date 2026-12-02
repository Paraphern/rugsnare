import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import http from 'node:http';
const api=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({meta:{results:{skip:0,limit:10,total:1}},results:[{recall_number:'fixture-1',classification:'fixture'}]}));});
await new Promise(r=>api.listen(0,'127.0.0.1',r));
const client=new Client({name:"local-contract-check",version:"1"});const transport=new StdioClientTransport({command:process.cwd()+"/node_modules/@oven/bun-linux-x64/bin/bun",args:[process.cwd()+"/node_modules/@cyanheads/openfda-mcp-server/dist/index.js"],env:{OPENFDA_BASE_URL:"http://127.0.0.1:"+api.address().port,PATH:process.env.PATH,HOME:process.cwd(),MCP_TRANSPORT_TYPE:"stdio",MCP_LOG_LEVEL:"error"},stderr:"pipe"});
transport.stderr.on("data",d=>process.stderr.write(d));
try{await client.connect(transport);const tools=(await client.listTools()).tools.filter(t=>t.name==='openfda_dataframe_query');fs.writeFileSync('../snapshot.json',JSON.stringify({tools},null,2));const stage=await client.callTool({name:'openfda_search_recalls',arguments:{category:'food',stage:true}}); const data=stage.structuredContent; if(!data?.canvas_id) throw new Error(JSON.stringify(stage).slice(0,2000));const sql='SELECT count(*) AS n FROM '+data.canvas_table;
for(const [id,args] of Object.entries({canonical:{query:sql},alias:{sql:sql},both:{query:sql,sql:'SELECT 2'},neither:{}})){const r=await client.callTool({name:tools[0].name,arguments:{canvas_id:data.canvas_id,...args}});console.log(id,JSON.stringify(r).slice(0,1700));}}finally{await client.close();api.close()}
