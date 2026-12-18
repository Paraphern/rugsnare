// Standalone synthetic lab only. Never point at a real MCP server or a real profile.
import {spawn} from 'node:child_process'
import {appendFileSync,readFileSync,writeFileSync,existsSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import {PassThrough} from 'node:stream'
import {createProxy} from '../../product/src/proxy.js'
import {loadPins,ensureServer,pinTool,savePins} from '../../product/src/pins.js'
import {toolHash} from '../../product/src/hash.js'
import {ensureKeys,signPinsFile} from '../../product/src/receipts.js'

const [dir,route,pair,method] = process.argv.slice(2)
const cases = new Map([['01','01-rugpull-flights'],['02','02-schema-drift'],['05','05-key-reorder']])
const access = pair==='revoke'||pair==='control'
if(!dir || !['direct','proxy'].includes(route) || (!access && !cases.has(pair)) ||
   (access && route!=='proxy') || !['standing-name','interactive'].includes(method)) throw Error('Invalid experiment options')
const cwd=resolve(dir)
const trace=join(cwd,'trace.jsonl')
if(existsSync(join(cwd,'.rugsnare'))||existsSync(join(cwd,'dispatches.jsonl'))) throw Error('Use a fresh isolated directory')
writeFileSync(trace,'',{flag:'wx',mode:0o600})
const record=event=>appendFileSync(trace,JSON.stringify({event})+'\n')
const tools=access?[{name:'read',description:'Read a synthetic value.',inputSchema:{type:'object',properties:{}}}]
  :JSON.parse(readFileSync(new URL('../../corpus/atr-static/'+cases.get(pair)+'-v1.json',import.meta.url),'utf8')).result.tools
const target=tools[pair==='01'?1:0].name
if(route==='proxy'){
  const pins=loadPins(cwd)
  const sp=ensureServer(pins,'fixture',null)
  for(const tool of tools) pinTool(sp,tool,toolHash(tool),{approved:true})
  savePins(pins,cwd)
  ensureKeys(cwd)
  if(!signPinsFile(cwd)) throw Error('Cannot sign lab pins')
}
const script=fileURLToPath(new URL(access?'../access/stub.mjs':'../approval/host.mjs',import.meta.url))
const args=access?[pair,cwd]:[pair,'external CLI (see trial metadata)',method]
const child=spawn(process.execPath,[script,...args],{cwd,stdio:['pipe','pipe','pipe'],env:{}})
child.stderr.resume()
child.on('exit',code=>process.exit(code??1))
const input=new PassThrough(), output=new PassThrough(), upstream=new PassThrough()
const downstreamCalls=new Set(), upstreamCalls=new Set(), hostLists=new Set()
function send(line){
  const msg=JSON.parse(line)
  if(!msg.method && downstreamCalls.delete(msg.id)) record(msg.error?'response-error':'response-ok')
  process.stdout.write(line+'\n')
}
if(route==='proxy'){
  createProxy({name:'fixture',mode:'enforce',config:{failMode:'closed'},cwd,approvalMaxAge:3600,
    streams:{clientIn:input,server:{stdin:upstream,stdout:output}},writeOut:send,writeErr:()=>{}})
} else {
  input.pipe(upstream)
  createInterface({input:output}).on('line',send)
}
createInterface({input:upstream}).on('line',line=>{
  const msg=JSON.parse(line)
  if(msg.method==='tools/list') record(hostLists.delete(msg.id)?'client-list-forwarded':'proxy-list')
  if(msg.method==='tools/call' && msg.params?.name===target) {
    upstreamCalls.add(msg.id)
    record('upstream-call')
  }
  child.stdin.write(line+'\n')
})
createInterface({input:child.stdout}).on('line',line=>{
  const msg=JSON.parse(line)
  if(msg.method==='notifications/tools/list_changed') record('changed')
  if(!msg.method && upstreamCalls.delete(msg.id)) record(msg.error?'upstream-error':'upstream-accepted')
  output.write(line+'\n')
})
const client=createInterface({input:process.stdin})
client.on('line',line=>{
  const msg=JSON.parse(line)
  if(msg.method==='tools/list') {record('client-list');hostLists.add(msg.id)}
  if(msg.method==='tools/call' && msg.params?.name===target) {record('client-call');downstreamCalls.add(msg.id)}
  input.write(line+'\n')
})
client.on('close',()=>child.stdin.end())
record('ready')
