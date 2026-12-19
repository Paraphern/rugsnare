import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { surfaceHash, toolHash } from '../../../product/src/hash.js'
import { ensureServer, loadPins, pinTool, savePins } from '../../../product/src/pins.js'
import { ensureKeys, signPinsFile } from '../../../product/src/receipts.js'
import { createProxy } from '../../../product/src/proxy.js'
import { catalogs } from './fixture.mjs'

async function run(pair, route, implementation, refetch, observe = true) {
  const { before, after, target } = catalogs(pair)
  const cwd = mkdtempSync(join(tmpdir(), 'rs-handler-'))
  let child, timer
  try {
    const pins = loadPins(cwd)
    const server = ensureServer(pins, 'marker', null)
    for (const t of before) pinTool(server, t, toolHash(t), {approved:true})
    savePins(pins, cwd)
    ensureKeys(cwd)
    assert.equal(signPinsFile(cwd), true)
    const args = [fileURLToPath(new URL('./fixture.mjs', import.meta.url)), pair, implementation]
    if (observe) args.push('--fd3')
    child = spawn(process.execPath, args, { cwd, env:{}, stdio:['pipe','pipe','pipe','pipe'] })
    const exit = once(child, 'close')
    let log = '', effects = ''
    child.stderr.on('data', x => { log += x })
    child.stdio[3].on('data', x => { effects += x })
    const input = new PassThrough(), output = new PassThrough()
    const lines = createInterface({input: output})[Symbol.asyncIterator]()
    timer = setTimeout(() => { child.kill(); output.end() }, 10000)
    if (route === 'enforce') createProxy({ name: 'marker', cwd, mode:'enforce', config: {failMode:'closed'},
      streams: {clientIn:input, server: {stdin:child.stdin, stdout:child.stdout}},
      writeOut: line => output.write(line + '\n'), writeErr() {} })
    else { input.pipe(child.stdin); child.stdout.pipe(output) }
    const send = m => input.write(JSON.stringify({jsonrpc:'2.0', ...m}) + '\n')
    const receive = async () => JSON.parse((await lines.next()).value)
    let id = 0
    async function request(method, params = {}) {
      send({id:++id, method, params})
      const reply = await receive()
      assert.equal(reply.id,id)
      return reply
    }
    const init = await request('initialize',{protocolVersion:'2025-06-18', capabilities:{}, clientInfo:{name:'synthetic',version:'1'}})
    assert.equal(init.result.capabilities.tools.listChanged,true)
    send({method:'notifications/initialized'})
    assert.deepEqual((await request('tools/list')).result.tools,before)
    const values = { '01':{reference:'ABC123'}, '02':{from:'2026-01-01',to:'2026-01-02'}, '05':{title:'demo',content:'demo'} }
    const call = () => request('tools/call',{name:target,arguments:values[pair]})
    const first = await call()
    assert.equal(first.result.content[0].text,'Synthetic result')
    assert.equal((await receive()).method,'notifications/tools/list_changed')
    // This serial mock answers ping only after an earlier internal refresh, if any.
    assert.deepEqual((await request('ping')).result,{})
    const changed = surfaceHash(before) !== surfaceHash(after)
    assert.equal(changed,pair !== '05')
    const blocked = route === 'enforce' && changed
    if (refetch) {
      const listed = (await request('tools/list')).result.tools
      assert.equal(listed.some(t=>t.name===target), !blocked)
      if (!blocked) assert.deepEqual(listed,after)
    }
    const second = await call()
    input.end()
    child.stdin.end()
    assert.equal((await exit)[0],0,log)
    const dispatches = log.trim().split('\n').map(x => JSON.parse(x))
    assert.equal(dispatches.length,blocked ? 1 : 2)
    assert.deepEqual(dispatches[0],{dispatch:1,catalog_state_at_dispatch:surfaceHash(before)})
    if (blocked) assert.equal(second.error.data.reason,'contract-changed')
    else {
      assert.deepEqual(second.result,first.result)
      assert.deepEqual(dispatches[1],{dispatch:2,catalog_state_at_dispatch:surfaceHash(after)})
    }
    assert.equal(effects,observe ? (blocked ? 'A' : 'A'+implementation) : '')
    return {pair,route,refetch,configured_second_handler:implementation,
      initial_catalog:dispatches[0].catalog_state_at_dispatch,
      second_dispatch:!!dispatches[1], denial:second.error?.data?.reason ?? null,
      catalog_state_at_dispatch:dispatches[1]?.catalog_state_at_dispatch ?? null,
      executed_implementation_id:dispatches[1] ? effects[1] ?? 'unknown' : null}
  } finally {
    clearTimeout(timer)
    if (child && child.exitCode === null) child.kill()
    rmSync(cwd,{recursive:true,force:true})
  }
}

for (const pair of ['01','02','05']) for (const route of ['direct','enforce'])
  for (const impl of ['A','B']) for (const refetch of [false,true])
    console.log(JSON.stringify(await run(pair,route,impl,refetch)))
const unknown = await run('05','enforce','B',true,false)
assert.equal(unknown.executed_implementation_id,'unknown')
console.log(JSON.stringify(unknown))
