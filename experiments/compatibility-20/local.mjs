import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {mkdirSync,writeFileSync,mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
const moduleAt=file=>import(pathToFileURL(resolve(process.argv[2],'product/src',file)))
const {checkResults}=await moduleAt('impact.js')
const {responseMonitor}=await moduleAt('response-monitor.js')
const dir=mkdtempSync(resolve('data-'))
writeFileSync(dir+'/sample.txt','demo')
const observations=[],catalog=[]
for(const kind of ['filesystem','everything']){
 const client=new Client({name:'local-test',version:'1'})
 const transport=new StdioClientTransport({command:process.execPath,args:[resolve('node_modules/.bin/mcp-server-'+kind),...(kind==='filesystem'?[dir]:[])],env:{PATH:process.env.PATH,HOME:dir},stderr:'ignore'})
 try{
  await client.connect(transport)
  const {tools,nextCursor}=await client.listTools()
  if(nextCursor) throw Error('partial list')
  const rows=kind==='filesystem'?[['list_directory',{path:dir}],['read_text_file',{path:dir+'/sample.txt'}],['list_allowed_directories',{}]]:['Chicago','New York','Los Angeles'].map(location=>['get-structured-content',{location}])
  const calls=[]
  for(const [name,args] of rows){
   const result=await client.callTool({name,arguments:args})
   calls.push({id:String(calls.length),tool:name,result})
  }
  catalog.push(...tools.filter(t=>calls.some(c=>c.tool===t.name)))
  const checks=checkResults({tools},calls)
  console.log(kind,tools.length,tools.filter(t=>t.outputSchema).length,checks.map(x=>[x.tool,x.status]))
  if(checks.some(x=>x.status!=='accepted')) throw Error('review the results')
  const monitor=responseMonitor({checkResults:true},kind,dir)
  monitor.send({id:1,method:'tools/list'})
  monitor.receive({id:1,result:{tools}})
  for(const c of calls)observations.push([monitor,{id:2,method:'tools/call',params:{name:c.tool}},{id:2,result:c.result}])
 }finally{await client.close()}
}
const timings=[]
for(let round=0;round<35;round++){
 const start=performance.now()
 for(let n=0;n<1000;n++)for(const [monitor,req,res] of observations){monitor.send(req);monitor.receive(res)}
 if(round>=5)timings.push((performance.now()-start)/observations.length)
}
timings.sort((a,b)=>a-b)
console.log('monitor only, microseconds per exchange, median and p95 of batch means',(timings[14]+timings[15])/2,timings[28])

// Replay the same successful exchanges through the proxy over in-memory stdio.
const {createProxy}=await moduleAt('proxy.js')
const {readEvents}=await moduleAt('events.js')
const {PassThrough}=await import('node:stream')
const {rmSync}=await import('node:fs')
const make=enabled=>{
 const cwd=mkdtempSync(resolve('proxy-'))
 const clientIn=new PassThrough(),server={stdin:new PassThrough(),stdout:new PassThrough()}
 server.stdin.resume()
 let count=0
 createProxy({name:'benchmark',config:{checkResults:enabled},cwd,streams:{clientIn,server},writeErr:()=>{},writeOut:()=>count++})
 const send=(stream,msg)=>stream.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n')
 send(clientIn,{id:1,method:'tools/list'})
 send(server.stdout,{id:1,result:{tools:catalog}})
 let id=1
 return {
 run(){
  const start=performance.now()
  for(let n=0;n<40;n++)for(const [,req,res] of observations){
   send(clientIn,{...req,id:++id});send(server.stdout,{...res,id})
  }
  if(count!==id)throw Error('missing response')
  return (performance.now()-start)*1000/(40*observations.length)
 },
 close(){
  if(readEvents(cwd).some(e=>e.kind==='response-contract'))throw Error('unexpected warning')
  rmSync(cwd,{recursive:true})
 }}
}
const off=make(false),on=make(true),runs=[]
for(let i=0;i<36;i++){
 const pair=i%2?[off.run(),on.run()]:[on.run(),off.run()].reverse()
 if(i>=6)runs.push([...pair,pair[1]-pair[0]])
}
for(let col=0;col<3;col++){
 const sorted=runs.map(r=>r[col]).sort((a,b)=>a-b)
 console.log(['off','on','paired delta'][col],(sorted[14]+sorted[15])/2,sorted[28])
}
off.close();on.close();rmSync(dir,{recursive:true})
