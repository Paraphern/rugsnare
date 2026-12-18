import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { identify } from './plan.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const dir = resolve(process.argv[2] ?? join(here, 'crossover'))
const order = ['before-1', 'after-1', 'after-2', 'before-2']
const builds = {}
const rows = []
let environment
for (const label of order) {
  const file = join(dir, label + '.json')
  execFileSync(process.execPath, [join(here, 'verify.mjs'), file])
  const { product, runs, ...settings } = JSON.parse(readFileSync(file, 'utf8'))
  const build = label.split('-')[0]
  builds[build] ??= product
  environment ??= settings
  assert.deepEqual(product, builds[build])
  assert.deepEqual(settings, environment)
  rows.push(...runs.map(r => ({ ...r, build })))
}
assert.notEqual(builds.before.srcSha256, builds.after.srcSha256)
if (process.argv[3]) assert.deepEqual(builds.after, identify(process.argv[3]))
if (process.argv[4]) assert.deepEqual(builds.before, identify(process.argv[4]))
const sum = (rs, key) => rs.reduce((n, r) => n + r[key], 0)
const median = values => {
  const sorted = [...values].sort((a, b) => a - b)
  assert.equal(sorted.length, 4)
  return (sorted[1] + sorted[2]) / 2
}
const delta = (a, b) => (100 * (b / a - 1)).toFixed(1) + '%'
const total = sum(rows, 'completed')
const correlated = sum(rows.map(r => r.includingWarmup), 'correlated')
console.log('Verified', total, 'timed calls and', correlated - total, 'warmups.')
console.log('| Transport | Target | Before/s | After/s | Change | p50 ms | p95 ms | p99 ms | Peak RSS MiB |')
console.log('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
for (const transport of ['stdio', 'http']) {
  for (const target of ['off', 'enforce']) {
    const select = build => rows.filter(r => r.build === build && r.transport === transport && r.targetMode === target)
    const rate = rs => sum(rs, 'completed') * 1000 / sum(rs, 'elapsedMs')
    const pair = [select('before'), select('after')]
    const [before, after] = pair.map(rate)
    const latencies = ['p50', 'p95', 'p99'].map(key =>
      pair.map(rs => median(rs.map(r => r.latencyMs[key])).toFixed(4)).join(' → '))
    const peak = pair.map(rs => Math.max(...rs.map(r => r.proxyRssMiB.peak)).toFixed(1)).join(' → ')
    console.log('| ' + [transport, target, Math.round(before), Math.round(after), delta(before, after),
      ...latencies, peak].join(' | ') + ' |')
  }
}
