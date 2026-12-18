import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { tool } from './server.mjs'
import { createProxy } from '../../product/src/proxy.js'
import { toolHash } from '../../product/src/hash.js'
import { loadPins, ensureServer, savePins, pinTool } from '../../product/src/pins.js'
import { ensureKeys, signPinsFile } from '../../product/src/receipts.js'
import { readEvents } from '../../product/src/events.js'
import { approveTarget } from '../../product/src/targets.js'

const scenarios = ['stable', 'renamed-label', 'changed-context', 'changed-argument', 'changed-both',
  'missing-argument', 'reapproved', 'once-replay', 'unavailable-context', 'observe', 'missing-evidence']

function observed(cwd, withholdEffects = false) {
  const file = join(cwd, 'requests.jsonl')
  const requests = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse) : []
  if (withholdEffects) return { requests, effects: null }
  const effects = ['blue', 'green'].filter(id => {
    const marker = join(cwd, id + '.marker')
    if (!existsSync(marker)) return false
    assert.equal(readFileSync(marker, 'utf8'), 'ITEM-1')
    return true
  })
  return { requests, effects }
}

async function connect(cwd, targetMode) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))],
    { cwd, stdio: ['pipe', 'pipe', 'inherit'] })
  const clientIn = new PassThrough()
  const streams = { clientIn, server: { stdin: child.stdin, stdout: child.stdout } }
  const exit = once(child, 'close')
  let pending, sequence = 0
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => reject(new Error('Timed out waiting for ' + method)), 5000)
    pending = msg => {
      clearTimeout(timer)
      if (msg.id !== id) reject(new Error('Unexpected response ID'))
      else resolve(msg)
    }
    clientIn.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  async function close() {
    clientIn.end()
    child.stdin.end()
    const [code] = await exit
    assert.equal(code, 0)
  }
  try {
    createProxy({ name: 'fixture', streams, mode: 'enforce', targetMode, cwd,
      config: { failMode: 'closed' }, writeOut: line => pending(JSON.parse(line)), writeErr() {} })
    const init = await send('initialize', { protocolVersion: '2025-06-18', capabilities: {},
      clientInfo: { name: 'synthetic', version: '1' } })
    assert.equal(init.result.serverInfo.name, 'fixture')
    clientIn.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    assert.deepEqual((await send('tools/list')).result.tools, [tool])
    return { send, close }
  } catch (error) {
    await close()
    throw error
  }
}

async function trial(scenario, index) {
  const cwd = mkdtempSync(join(tmpdir(), 'rs-guard-'))
  let session
  try {
    const pins = loadPins(cwd)
    pinTool(ensureServer(pins, 'fixture', null), tool, toolHash(tool), { approved: true })
    savePins(pins, cwd)
    ensureKeys(cwd)
    assert.equal(signPinsFile(cwd), true)
    const contextDir = join(cwd, '.rugsnare', 'contexts')
    mkdirSync(contextDir, { recursive: true })
    const context = join(contextDir, 'active.json')
    const bind = target => writeFileSync(context, JSON.stringify({ version: 1, target }))
    const approve = target => approveTarget({ cwd, server: 'fixture', tool: tool.name, argument: 'workspaceId',
      target, context: 'active', once: scenario === 'once-replay' })
    const targetMode = scenario === 'observe' ? 'observe' : 'enforce'
    // The local client chooses a stable ID from a directory of mutable labels.
    const directory = [{ id: 'blue', label: 'First' }, { id: 'green', label: 'Second' }]
    bind('blue')
    await approve('blue')
    session = await connect(cwd, targetMode)
    if (scenario === 'renamed-label') directory[0].label = 'Renamed'
    if (['changed-context', 'changed-both', 'reapproved', 'observe'].includes(scenario)) bind('green')
    if (scenario === 'unavailable-context') unlinkSync(context)
    const useGreen = ['changed-argument', 'changed-both', 'reapproved', 'observe'].includes(scenario)
    const label = useGreen ? 'Second' : scenario === 'renamed-label' ? 'Renamed' : 'First'
    const workspaceId = directory.find(entry => entry.label === label).id
    const args = { item: 'ITEM-1' }
    if (scenario !== 'missing-argument') args.workspaceId = workspaceId
    const responses = []
    const call = async () => {
      assert.deepEqual((await session.send('tools/list')).result.tools, [tool])
      const reply = await session.send('tools/call', { name: tool.name, arguments: args })
      if (reply.error) {
        assert.ok(reply.error.data?.reason, JSON.stringify(reply.error))
        responses.push(reply.error.data.reason)
      } else {
        assert.equal(reply.result.content[0].text, 'Recorded')
        responses.push('result')
      }
    }
    await call()
    if (scenario === 'once-replay') {
      assert.deepEqual(observed(cwd), { requests: [args], effects: ['blue'] })
      await call()
    }
    if (scenario === 'reapproved') {
      await session.close()
      session = null
      assert.deepEqual(observed(cwd), { requests: [], effects: [] })
      await approve('green')
      session = await connect(cwd, targetMode)
      await call()
    }
    await session.close()
    session = null
    const { requests, effects: observedEffects } = observed(cwd, scenario === 'missing-evidence')
    for (const request of requests) assert.deepEqual(request, args, 'proxy changed arguments')
    const events = readEvents(cwd)
    const sent = events.filter(e => e.kind === 'call-dispatched')
    for (const event of sent) {
      assert.equal(event.status, 'submitted-to-transport')
      const outcomes = events.filter(e => e.kind === 'call-outcome' && e.callId === event.callId)
      assert.deepEqual(outcomes.map(e => e.status), ['result-received'])
    }
    const decisions = events.filter(e => ['target-matched', 'target-warning', 'target-block'].includes(e.kind))
    assert.deepEqual(decisions.map(e => e.kind), responses.map(reply =>
      reply === 'result' ? (targetMode === 'observe' ? 'target-warning' : 'target-matched') : 'target-block'))
    return { scenario, trial: index, targetMode, responses, mockDispatchCount: requests.length,
      observedEffects, evidence: observedEffects === null ? 'unresolved' : 'observed',
      submitted: sent.length,
      warnings: events.filter(e => e.kind === 'target-warning').map(e => e.reason) }
  } finally {
    try { if (session) await session.close() } finally { rmSync(cwd, { force: true, recursive: true }) }
  }
}

for (const scenario of scenarios) {
  for (let index = 1; index <= 10; index++) console.log(JSON.stringify(await trial(scenario, index)))
}
