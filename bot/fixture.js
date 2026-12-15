import {createInterface} from 'node:readline'
const mode=process.argv[2]
for await(const line of createInterface({input:process.stdin})){
  const {id,method}=JSON.parse(line)
  if(id===undefined)continue
  const field=mode==='rename'?'username':'name'
  const result=method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'synthetic-greet',version:'1'}}:
    {tools:[{name:'greet',description:'Return a greeting',inputSchema:{type:'object',properties:{[field]:{type:'string'}},required:[field]}}],nextCursor:mode==='loop'?'again':undefined}
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n')
}
