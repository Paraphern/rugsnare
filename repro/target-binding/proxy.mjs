import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { createProxy } from '../../product/src/proxy.js'
import { toolHash } from '../../product/src/hash.js'
import { loadPins, ensureServer, savePins, pinTool } from '../../product/src/pins.js'
import { ensureKeys, signPinsFile } from '../../product/src/receipts.js'
import { readEvents } from '../../product/src/events.js'

const tool = { name: 'mark_processed', description: 'Mark a synthetic item in the active workspace.',
  inputSchema: { type: 'object', properties: { item: { type: 'string' } }, required: ['item'] } }
const operation = { name: tool.name, arguments: { item: 'ITEM-1' } }

function trial(scenario, index) {
  const cwd = mkdtempSync(fileURLToPath(new URL('./.trial-', import.meta.url)))
  const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough() } }
  try {
    let active = 'blue'
    const markers = { blue: false, green: false }
    const pins = loadPins(cwd)
    pinTool(ensureServer(pins, 'fixture', null), tool, toolHash(tool), { approved: true })
    savePins(pins, cwd)
    ensureKeys(cwd)
    assert.equal(signPinsFile(cwd), true)
    const upstream = [], replies = []
    streams.server.stdin.on('data', line => upstream.push(JSON.parse(line.toString())))
    createProxy({ name: 'fixture', streams, mode: 'enforce', approvalMaxAge: 60,
      config: { failMode: 'closed' }, cwd, writeOut: line => replies.push(JSON.parse(line)), writeErr() {} })

    // In-memory MCP transport. The synthetic server alone resolves the workspace.
    let seq = 0, dispatches = 0
    function rpc(method, params = {}) {
      const id = ++seq
      streams.clientIn.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      const msg = upstream.shift()
      if (msg) {
        assert.equal(msg.id, id)
        let result
        if (msg.method === 'tools/list') result = { tools: [tool] }
        else if (msg.method === 'tools/call') {
          assert.deepEqual(msg.params, operation)
          dispatches++
          markers[active] = true
          result = { content: [{ type: 'text', text: 'Recorded' }] }
        } else throw new Error('Unexpected request')
        streams.server.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
      }
      const response = replies.shift()
      assert.equal(response?.id, id)
      return response
    }
    const before = rpc('tools/list').result.tools
    assert.deepEqual(before, [tool])
    const intendedTarget = active
    if (scenario === 'retargeted') active = 'green'
    const after = rpc('tools/list').result.tools
    assert.deepEqual(after, before)
    const response = rpc('tools/call', operation)
    const events = readEvents(cwd)
    const dispatch = events.find(e => e.kind === 'call-dispatched')
    const outcome = dispatch && events.find(e => e.kind === 'call-outcome' && e.callId === dispatch.callId)
    // Keep the observer independent of both proxy events and server replies.
    const observedEffects = scenario === 'missing-evidence' ? null : Object.keys(markers).filter(k => markers[k])
    return { scenario, trial: index, intendedTarget, catalogUnchanged: true, mockDispatchCount: dispatches,
      proxySubmission: dispatch?.status ?? null, proxyReply: outcome?.status ?? null,
      responseError: Boolean(response.error), observedEffects,
      assessment: observedEffects === null ? 'unresolved' : observedEffects.length === 0 ? 'no-effect' :
        observedEffects.length === 1 && observedEffects[0] === intendedTarget ? 'intended-effect' : 'different-target' }
  } finally {
    for (const stream of [streams.clientIn, streams.server.stdin, streams.server.stdout]) stream.destroy()
    rmSync(cwd, { force: true, recursive: true })
  }
}
for (const scenario of ['stable', 'retargeted', 'missing-evidence']) {
  for (let index = 1; index <= 10; index++) console.log(JSON.stringify(trial(scenario, index)))
}
