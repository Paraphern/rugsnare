import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {collectToolPages} from 'rugsnare/src/tool-pages.js'
import {review} from './review.js'
const [cmd,...args]=process.argv.slice(2)
if(!cmd)throw Error('Usage: node snapshot.js <trusted executable> [arguments...]')
const child=spawn(cmd,args,{shell:false,stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH}})
const lines=createInterface({input:child.stdout,crlfDelay:Infinity})
const stream=lines[Symbol.asyncIterator]()
const timer=setTimeout(()=>child.kill('SIGKILL'),15000)
let seq=0
function send(msg){child.stdin.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n')}
async function ask(method,params){
  send({id:++seq,method,params})
  for(;;){
    const {value,done}=await stream.next()
    if(done)throw Error('No response')
    const msg=JSON.parse(value)
    if(msg.id===seq&&!msg.method&&msg.jsonrpc==='2.0')return msg
  }
}
try{
  const init=await ask('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'rugsnare',version:'1.7.2'}})
  if(!init.result?.capabilities?.tools||init.error)throw Error('No tools')
  send({method:'notifications/initialized'})
  const tools=(await collectToolPages(params=>ask('tools/list',params))).map(({name,description,inputSchema,outputSchema})=>JSON.parse(JSON.stringify({name,description,inputSchema,outputSchema})))
  tools.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
  review({tools},{tools})
  const out=JSON.stringify({tools},null,2)+'\n'
  if(Buffer.byteLength(out)>262144)throw Error('Too large')
  process.stdout.write(out)
}catch{
  console.error('Snapshot failed. Check the trusted server, schema, pagination and 15 second limit.')
  process.exitCode=1
}finally{
  clearTimeout(timer)
  lines.close()
  child.kill('SIGKILL')
}
