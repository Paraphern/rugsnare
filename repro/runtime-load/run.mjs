import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request, Agent } from 'node:http'
import { availableParallelism, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { plan, sessions, calls, warmup, sampleMs, round, identify } from './plan.mjs'
import { tool } from './mock.mjs'

assert.equal(process.platform, 'linux', 'The sampler requires Linux /proc')
const root = resolve(process.argv[2] ?? fileURLToPath(new URL('../../product', import.meta.url)))
const product = identify(root)
const source = name => import(pathToFileURL(join(root, 'src', name + '.js')).href)
const { toolHash } = await source('hash')
const { ensureServer, savePins, pinTool } = await source('pins')
const { ensureKeys, signPinsFile } = await source('receipts')
const { approveTarget } = await source('targets')
const { readEvents } = await source('events')
const fixture = fileURLToPath(new URL('./mock.mjs', import.meta.url))
const server = 'load-fixture'

function seed(cwd, endpoint) {
  const pins = { version: 1, servers: {} }
  pinTool(ensureServer(pins, server, endpoint), tool, toolHash(tool), { approved: true })
  savePins(pins, cwd)
  ensureKeys(cwd)
  assert.ok(signPinsFile(cwd))
  approveTarget({ cwd, server, tool: tool.name, argument: 'workspaceId', target: 'blue', context: 'active' })
  const folder = join(cwd, '.rugsnare', 'contexts')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'active.json'), JSON.stringify({ version: 1, target: 'blue' }))
}

function launch(cwd, args, children) {
  const child = spawn(process.execPath, args, { cwd, env: { HOME: cwd, PATH: process.env.PATH } })
  child.closed = once(child, 'close')
  children.push(child)
  return child
}

function post(url, agent, body) {
  return new Promise((resolve, reject) => {
    const req = request(url, { agent, method: 'POST', headers: { 'content-type': 'application/json' } }, res => {
      let text = ''
      res.on('data', chunk => { text += chunk })
      res.on('error', reject)
      res.on('end', () => resolve(text))
    })
    req.on('error', reject)
    req.end(body)
  })
}

async function start(s, transport, targetMode) {
  const { cwd, children } = s
  const http = transport === 'http'
  let endpoint = { command: process.execPath, args: [fixture] }
  let options = ['--', endpoint.command, ...endpoint.args]
  if (http) {
    s.mock = launch(cwd, [fixture, 'http'], children)
    s.mock.stderr.pipe(process.stderr, { end: false })
    const [port] = await Promise.race([
      once(createInterface({ input: s.mock.stdout }), 'line'),
      s.mock.closed.then(() => { throw Error('HTTP fixture exited during startup') })
    ])
    assert.match(port, /^\d+$/)
    endpoint = { url: 'http://127.0.0.1:' + port + '/mcp' }
    options = ['--url', endpoint.url, '--port', '0']
  }
  seed(cwd, endpoint)
  const cli = launch(cwd, [join(root, 'src/cli.js'), 'run', '--name', server,
    '--mode', 'enforce', '--fail-closed', '--approval-max-age', '3600', '--target-mode', targetMode, ...options], children)
  s.cli = cli
  const errors = createInterface({ input: cli.stderr })
  const ready = await new Promise((resolve, reject) => {
    errors.on('line', line => {
      const match = line.match(/listening on (http:\/\/127\.0\.0\.1:\d+\/mcp)/)
      if (http && match) resolve(match[1])
      else if (!http && line.includes('proxying "load-fixture"')) resolve(null)
      else if (!line.includes('target mode') && !line.includes('Ctrl+C') && !line.includes('enforce:')) console.error(line)
    })
    errors.on('close', () => reject(Error('Proxy exited during startup')))
  })
  const lines = createInterface({ input: cli.stdout })[Symbol.asyncIterator]()
  if (http) s.agent = new Agent({ keepAlive: true, maxSockets: 1 })
  let seq = 0
  async function rpc(method, params, notify = false) {
    const id = notify ? undefined : ++seq
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params })
    let line
    if (http) line = await post(ready, s.agent, body)
    else {
      cli.stdin.write(body + '\n')
      if (!notify) line = (await lines.next()).value
    }
    if (notify) return
    const reply = JSON.parse(line)
    assert.equal(reply.id, id)
    assert.ok(reply.result && !reply.error, 'Expected a result for ' + method)
    return reply.result
  }
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {},
    clientInfo: { name: 'load-client', version: '1' } })
  assert.equal(init.serverInfo.name, server)
  await rpc('notifications/initialized', {}, true)
  assert.deepEqual((await rpc('tools/list', {})).tools, [tool])
  s.call = async item => {
    const result = await rpc('tools/call', { name: tool.name, arguments: { workspaceId: 'blue', item } })
    assert.equal(result.content[0].text, String(item))
  }
  for (let i = 1; i <= warmup; i++) await s.call(i)
}

async function finish(s, targetMode) {
  if (s.mock) {
    s.agent.destroy()
    s.cli.kill('SIGTERM')
    const [, signal] = await s.cli.closed
    assert.equal(signal, 'SIGTERM')
    s.mock.stdin.end()
    assert.equal((await s.mock.closed)[0], 0)
  } else {
    s.cli.stdin.end()
    assert.equal((await s.cli.closed)[0], 0)
  }
  const total = warmup + calls
  const accepted = Number(readFileSync(join(s.cwd, 'accepted.txt')))
  assert.equal(accepted, total)
  const events = readEvents(s.cwd)
  const dispatched = events.filter(e => e.kind === 'call-dispatched')
  const outcomes = events.filter(e => e.kind === 'call-outcome')
  assert.equal(dispatched.length, total)
  assert.equal(outcomes.length, total)
  const ids = new Set(dispatched.map(e => e.callId))
  assert.equal(ids.size, total)
  for (const e of outcomes) {
    assert.equal(e.status, 'result-received')
    assert.ok(ids.delete(e.callId))
  }
  const matches = events.filter(e => e.kind === 'target-matched').length
  assert.equal(matches, targetMode === 'off' ? 0 : total)
  assert.ok(!events.some(e => e.kind === 'target-block' || e.kind === 'target-warning'))
  return { accepted, matched: matches, correlated: outcomes.length }
}

async function run(spec) {
  const directory = mkdtempSync(join(tmpdir(), 'rs-load-'))
  const group = Array.from({ length: sessions }, (_, i) =>
    ({ cwd: join(directory, String(i)), children: [] }))
  let timer, sampleFailure
  function stop() {
    for (const s of group) {
      s.agent?.destroy()
      for (const child of s.children) if (child.exitCode == null && !child.signalCode) child.kill('SIGKILL')
    }
  }
  const watchdog = setTimeout(stop, 180000)
  const rss = []
  function sample() {
    try {
      const kib = group.map(s => Number(readFileSync('/proc/' + s.cli.pid + '/status', 'utf8')
        .match(/^VmRSS:\s+(\d+) kB$/m)[1]))
      rss.push(round(kib.reduce((a, b) => a + b) / 1024))
    } catch (error) {
      sampleFailure = error
    }
  }
  try {
    for (const s of group) mkdirSync(s.cwd)
    await Promise.all(group.map(s => start(s, spec.transport, spec.targetMode)))
    const timings = []
    sample()
    timer = setInterval(sample, sampleMs)
    const begin = performance.now()
    await Promise.all(group.map(async s => {
      for (let i = 1; i <= calls; i++) {
        const before = performance.now()
        await s.call(warmup + i)
        timings.push(performance.now() - before)
      }
    }))
    const elapsedMs = round(performance.now() - begin)
    clearInterval(timer)
    sample()
    if (sampleFailure) throw sampleFailure
    const records = await Promise.all(group.map(s => finish(s, spec.targetMode)))
    const includingWarmup = {}
    for (const key of Object.keys(records[0])) {
      includingWarmup[key] = records.reduce((sum, record) => sum + record[key], 0)
    }
    timings.sort((a, b) => a - b)
    const percentile = p => round(timings[Math.ceil(timings.length * p / 100) - 1])
    const completed = timings.length
    assert.equal(completed, sessions * calls)
    return { ...spec, completed, includingWarmup, elapsedMs, callsPerSec: round(1000 * completed / elapsedMs),
      latencyMs: { p50: percentile(50), p95: percentile(95), p99: percentile(99), max: percentile(100) },
      proxyRssMiB: { start: rss[0], peak: Math.max(...rss), end: rss.at(-1), samples: rss.length } }
  } finally {
    clearInterval(timer)
    clearTimeout(watchdog)
    stop()
    await Promise.allSettled(group.flatMap(s => s.children.map(c => c.closed)))
    rmSync(directory, { recursive: true, force: true })
  }
}

const runs = []
for (const spec of plan) {
  const result = await run(spec)
  runs.push(result)
  console.error(JSON.stringify(result))
}
assert.deepEqual(identify(root), product, 'Selected package changed during measurement')
console.log(JSON.stringify({ product, node: process.version, platform: process.platform, arch: process.arch,
  parallelism: availableParallelism(), sessions, calls, warmup, sampleMs, runs }, null, 2))
