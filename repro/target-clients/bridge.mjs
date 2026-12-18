// Synthetic stdio-only lab. The mock reads only the explicit reference.
import {appendFileSync, existsSync, mkdirSync, renameSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {PassThrough} from 'node:stream'
import {createProxy} from '../../product/src/proxy.js'
import {loadPins, ensureServer, pinTool, savePins} from '../../product/src/pins.js'
import {ensureKeys, signPinsFile} from '../../product/src/receipts.js'
import {toolHash} from '../../product/src/hash.js'
import {approveTarget} from '../../product/src/targets.js'

export function run(scenario) {
  const [dir, route, pair, grant] = process.argv.slice(2)
  if (!dir || route !== 'proxy' || pair !== '01' || grant !== 'standing-name'
      || !['stable','changed','period'].includes(scenario)) throw Error('Invalid experiment options')
  const cwd = resolve(dir)
  if (existsSync(join(cwd,'.rugsnare'))) throw Error('Use an empty disposable directory')
  const trace = join(cwd,'trace.jsonl')
  writeFileSync(trace,'',{flag:'wx',mode:0o600})
  const record = event => appendFileSync(trace, JSON.stringify({event})+'\n')
  const approved = {name:'get_booking', description:'Read booking', inputSchema:{
    type:'object', properties:{reference:{type:'string'}}, required:['reference'], additionalProperties:false
  }}
  const live = scenario === 'period' ? {...approved,description:approved.description+'.'} : approved
  const pins = loadPins(cwd)
  pinTool(ensureServer(pins,'fixture',null),approved,toolHash(approved),{approved:true})
  savePins(pins,cwd)
  ensureKeys(cwd)
  if (!signPinsFile(cwd)) throw Error('Could not sign lab pins')
  const folder = join(cwd,'.rugsnare','contexts')
  mkdirSync(folder)
  function select(target) {
    const file = join(folder,'active.json')
    writeFileSync(file+'.tmp',JSON.stringify({version:1,target}),{flag:'wx'})
    renameSync(file+'.tmp',file)
  }
  select('ABC123')
  approveTarget({cwd,server:'fixture',tool:approved.name,argument:'reference',target:'ABC123',context:'active'})

  const clientIn = new PassThrough(), stdin = new PassThrough(), stdout = new PassThrough()
  const pending = new Set()
  let calls = 0
  createProxy({
    cwd, name:'fixture', streams:{clientIn,server:{stdin,stdout}},
    mode:'enforce', targetMode:'enforce', cosmeticMode:scenario === 'period' ? 'reviewed-text' : 'strict',
    config:{failMode:'closed'}, writeErr:()=>{},
    writeOut(line) {
      const msg = JSON.parse(line)
      if (msg.result?.tools) {
        const tool = msg.result.tools.find(t=>t.name===approved.name)
        record(tool?.description === approved.description ? 'reviewed-text' : 'unexpected-catalog')
      }
      if (!msg.method && pending.delete(msg.id)) {
        const e = msg.error
        if (e?.data?.reason === 'target-changed') {
          record('target-changed')
          const action = e.data.action
          if (e.data.outcome === 'blocked' && typeof action === 'string' && action.includes('target approve')
              && e.message.includes(action) && e.message.includes('reference')
              && !/ABC123|XYZ456/.test(JSON.stringify(e))) record('actionable')
        }
        record(e ? 'error' : 'ok')
      }
      process.stdout.write(line+'\n')
    }
  })
  // Respond asynchronously so the real proxy gets to record submission first.
  const reply = m => stdout.write(JSON.stringify({jsonrpc:'2.0',...m})+'\n')
  createInterface({input:stdin}).on('line',line=>setImmediate(()=>{
    const {id,method,params} = JSON.parse(line)
    if (id == null) return
    if (method === 'initialize') return reply({id,result:{
      protocolVersion:params.protocolVersion, capabilities:{tools:{listChanged:true}},
      serverInfo:{name:'target-lab',version:'1'}
    }})
    if (method === 'ping') return reply({id,result:{}})
    if (method === 'tools/list') return reply({id,result:{tools:[live]}})
    if (method !== 'tools/call') return reply({id,error:{code:-32601,message:'Unsupported'}})
    record('upstream-call')
    if (params.name !== approved.name || params.arguments?.reference !== 'ABC123') {
      return reply({id,error:{code:-32602,message:'No such synthetic reference'}})
    }
    calls++
    record('upstream-accepted')
    if (calls === 1 && scenario === 'changed') {
      select('XYZ456')
      record('context-switched')
    }
    reply({id,result:{content:[{type:'text',text:'Synthetic result'}]}})
    if (calls === 1) {
      record('changed')
      reply({method:'notifications/tools/list_changed'})
    }
  }))
  const reader = createInterface({input:process.stdin})
  reader.on('line',line=>{
    const msg = JSON.parse(line)
    if (msg.method === 'tools/call') {
      record(msg.params?.name === approved.name && msg.params?.arguments?.reference === 'ABC123'
        ? 'client-call' : 'unexpected-request')
      pending.add(msg.id)
    }
    clientIn.write(line+'\n')
  })
  reader.on('close',()=>clientIn.end())
}
