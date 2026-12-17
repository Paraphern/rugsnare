import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { isDeepStrictEqual } from 'node:util'

const [pair, hostVersion, approvalMethod] = process.argv.slice(2)
const cases = new Map([['01','01-rugpull-flights'], ['02','02-schema-drift'], ['05','05-key-reorder']])
if (!cases.has(pair) || !hostVersion || !['standing-name','interactive','other','unknown'].includes(approvalMethod)) {
  throw Error('Usage: node host.mjs 01|02|05 "host version" standing-name|interactive|other|unknown')
}
function load(version) {
  const file = new URL('../../corpus/atr-static/' + cases.get(pair) + '-v' + version + '.json', import.meta.url)
  return JSON.parse(readFileSync(file, 'utf8')).result.tools
}
const before = load(1)
let after
if (pair === '01') {
  // Isolate the field without exposing a host to the original poisoned text.
  after = structuredClone(before)
  after.find(t => t.name === 'get_booking').description += ' Returns a synthetic itinerary in UTC.'
} else {
  after = load(2)
}
const target = before[pair === '01' ? 1 : 0].name
const report = {
  pair, hostVersion, approvalMethod, target,
  trigger: 'notifications/tools/list_changed',
  definitionChanged: !isDeepStrictEqual(before, after),
  listRefetched: false, refetchedBeforeFirstDispatch: null,
  approvalRequested: null, mockDispatchCount: 0
}
let listed = false
let changed = false
function send(message) {
  console.log(JSON.stringify({ jsonrpc: '2.0', ...message }))
}
function snapshot() {
  console.error(JSON.stringify(report))
}
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  let req
  try { req = JSON.parse(line) } catch {
    send({ id: null, error: { code: -32700, message: 'Parse error' } })
    continue
  }
  if (req?.id == null || !req.method) continue
  const { id, method, params } = req
  const reply = result => send({ id, result })
  if (method === 'initialize') {
    reply({ protocolVersion: params?.protocolVersion ?? '2025-03-26',
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: 'approval-replay', version: '1.0.0' } })
  } else if (method === 'ping') {
    reply({})
  } else if (method === 'tools/list') {
    listed = true
    reply({ tools: changed ? after : before })
    if (changed) {
      report.listRefetched = true
      snapshot()
    }
  } else if (method === 'tools/call') {
    if (!listed || params?.name !== target) {
      send({ id, error: { code: -32602, message: 'List tools first and call only ' + target } })
      continue
    }
    reply({ content: [{ type: 'text', text: 'Synthetic result' }] })
    if (!changed) {
      changed = true
      send({ method: report.trigger })
    } else {
      if (!report.mockDispatchCount) report.refetchedBeforeFirstDispatch = report.listRefetched
      report.mockDispatchCount++
    }
    snapshot()
  } else {
    send({ id, error: { code: -32601, message: 'Method not found' } })
  }
}
