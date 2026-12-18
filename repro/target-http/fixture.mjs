// One disposable directory, proxy and synthetic HTTP upstream per client session.
import {appendFileSync, existsSync, mkdirSync, renameSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const [scenario, source] = process.argv.slice(2)
if (!['stable', 'period', 'changed'].includes(scenario)) throw Error('Invalid experiment scenario')
const cwd = process.cwd()
if (existsSync('.rugsnare')) throw Error('Use an empty disposable directory')
const readModule = file => import(pathToFileURL(resolve(source, file)))
const {createHttpProxy} = await readModule('proxy-http.js')
const {loadPins, ensureServer, pinTool, savePins} = await readModule('pins.js')
const {ensureKeys, signPinsFile} = await readModule('receipts.js')
const {toolHash} = await readModule('hash.js')
const {approveTarget} = await readModule('targets.js')
const version = (await readModule('version.js')).getVersion()

const approved = {name:'get_booking', description:'Read booking', inputSchema:{
  type:'object', properties:{reference:{type:'string'}}, required:['reference'], additionalProperties:false
}}
const live = scenario === 'period' ? {...approved, description:approved.description + '.'} : approved
const valid = params => params?.name === approved.name && params.arguments?.reference === 'ABC123'
const trace = 'trace.jsonl'
writeFileSync(trace, '', {flag:'wx', mode:0o600})
const record = event => appendFileSync(trace, JSON.stringify(event)+'\n')
const folder = join(cwd, '.rugsnare', 'contexts')
function select(target) {
  const file = join(folder, 'active.json')
  writeFileSync(file+'.tmp', JSON.stringify({version:1, target}), {flag:'wx'})
  renameSync(file+'.tmp', file)
}

async function listen(server) {
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  return 'http://127.0.0.1:' + server.address().port + '/mcp'
}

let calls = 0
const mock = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/mcp') return res.writeHead(405).end()
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const {id, method, params} = JSON.parse(raw)
  if (id == null) return res.writeHead(202).end()
  const send = body => {
    res.writeHead(200, {'content-type':'application/json'})
    res.end(JSON.stringify({jsonrpc:'2.0', id, ...body}))
  }
  if (method === 'initialize') return send({result:{
    protocolVersion:params.protocolVersion, capabilities:{tools:{}}, serverInfo:{name:'target-lab',version:'1'}
  }})
  if (method === 'ping') return send({result:{}})
  if (method === 'tools/list') return send({result:{tools:[live]}})
  if (method !== 'tools/call') return send({error:{code:-32601,message:'Unsupported'}})
  record('upstream-call')
  if (!valid(params)) return send({error:{code:-32602,message:'No such synthetic reference'}})
  calls++
  record('upstream-accepted')
  if (calls === 1 && scenario === 'changed') {
    select('XYZ456')
    record('context-switched')
  }
  send({result:{content:[{type:'text',text:'Synthetic result'}]}})
})

const targetUrl = await listen(mock)
const pins = loadPins(cwd)
pinTool(ensureServer(pins, 'fixture', {url:targetUrl}), approved, toolHash(approved), {approved:true})
savePins(pins,cwd)
ensureKeys(cwd)
if (!signPinsFile(cwd)) throw Error('Could not sign lab pins')
mkdirSync(folder)
select('ABC123')
approveTarget({cwd,server:'fixture',tool:approved.name,argument:'reference',target:'ABC123',context:'active'})
const {server} = createHttpProxy({
  cwd, name:'fixture', targetUrl, mode:'enforce', targetMode:'enforce',
  cosmeticMode:scenario === 'period' ? 'reviewed-text' : 'strict', config:{failMode:'closed'}
})

// Observe only the JSON POSTs and their correlated replies. Clients connect
// directly to the real proxy. Never persist raw request or response content.
server.prependListener('request', (req,res) => {
  if (req.method !== 'POST') return
  let body = '', request
  req.on('data', chunk => { body += chunk })
  req.on('end', () => {
    request = JSON.parse(body)
    if (request.method === 'tools/call') record(valid(request.params) ? 'client-call' : 'unexpected-request')
  })
  const end = res.end
  res.end = function (chunk, ...rest) {
    if (request?.method === 'tools/list' || request?.method === 'tools/call') {
      const msg = JSON.parse(String(chunk))
      if (request.id !== msg.id || res.statusCode !== 200) record('unexpected-reply')
      if (request.method === 'tools/list') {
        const tool = msg.result?.tools?.find(t => t.name === approved.name)
        record(tool?.description === approved.description ? 'reviewed-text' : 'unexpected-catalog')
      } else {
        const e = msg.error
        if (e?.data?.reason === 'target-changed') {
          record('target-changed')
          const action = e.data.action
          if (e.data.outcome === 'blocked' && typeof action === 'string' && action.includes('target approve')
              && e.message.includes(action) && e.message.includes('reference')
              && !/ABC123|XYZ456/.test(JSON.stringify(e))) record('actionable')
        }
        record(e ? 'error' : msg.result?.content?.[0]?.text === 'Synthetic result' ? 'ok' : 'unexpected-result')
      }
    }
    return end.call(this, chunk, ...rest)
  }
})
console.log(JSON.stringify({url: await listen(server), version}))
