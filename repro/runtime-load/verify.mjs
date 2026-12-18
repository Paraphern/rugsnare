import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { plan, sessions, calls, warmup, sampleMs, round, identify } from './plan.mjs'

const source = process.argv[2] ?? new URL('results.json', import.meta.url)
const data = JSON.parse(readFileSync(source, 'utf8'))
assert.match(data.product.version, /^\d+\.\d+\.\d+/)
assert.match(data.product.srcSha256, /^[0-9a-f]{64}$/)
if (process.argv[3]) assert.deepEqual(data.product, identify(process.argv[3]))
assert.equal(data.platform, 'linux')
assert.match(data.node, /^v\d+\.\d+\.\d+/)
assert.ok(Number.isInteger(data.parallelism) && data.parallelism > 0)
assert.deepEqual([data.sessions, data.calls, data.warmup, data.sampleMs], [sessions, calls, warmup, sampleMs])

const runs = data.runs
assert.equal(runs.length, plan.length)
for (const [i, r] of runs.entries()) {
  const { transport, targetMode, pair, completed, elapsedMs, callsPerSec, latencyMs, proxyRssMiB } = r
  assert.deepEqual({ transport, targetMode, pair }, plan[i])
  assert.equal(completed, sessions * calls)
  const total = sessions * (calls + warmup)
  assert.deepEqual(r.includingWarmup, { accepted: total, matched: targetMode === 'off' ? 0 : total, correlated: total })
  assert.ok(Number.isFinite(elapsedMs) && elapsedMs > 0)
  assert.equal(callsPerSec, round(1000 * completed / elapsedMs))
  const { p50, p95, p99, max } = latencyMs
  assert.ok([p50, p95, p99, max].every(Number.isFinite))
  assert.ok(p50 > 0 && p50 <= p95 && p95 <= p99 && p99 <= max && max <= elapsedMs)
  const { start, peak, end, samples } = proxyRssMiB
  assert.ok([start, peak, end].every(Number.isFinite))
  assert.ok(start > 0 && end > 0 && peak >= Math.max(start, end))
  assert.ok(Number.isInteger(samples) && samples > 2)
}

console.log('Verified ' + sessions * calls * runs.length + ' timed calls across ' + runs.length + ' runs.')
console.log('| Transport | Pair | Target | Calls/s | p50 ms | p95 ms | p99 ms | Peak RSS MiB |')
console.log('| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |')
for (const r of runs) {
  const { p50, p95, p99 } = r.latencyMs
  console.log('| ' + [r.transport, r.pair, r.targetMode, Math.round(r.callsPerSec),
    p50.toFixed(3), p95.toFixed(3), p99.toFixed(3), r.proxyRssMiB.peak.toFixed(1)].join(' | ') + ' |')
}
for (const transport of ['stdio', 'http']) {
  const subset = runs.filter(r => r.transport === transport)
  const times = mode => subset.filter(r => r.targetMode === mode).reduce((sum, r) => sum + r.elapsedMs, 0)
  const deltas = [1, 2].map(pair => {
    const p50 = mode => subset.find(r => r.pair === pair && r.targetMode === mode).latencyMs.p50
    return round(p50('enforce') - p50('off'))
  })
  console.log(transport, 'paired p50 differences (ms)', deltas.join(', '),
    'throughput change across both pairs', (100 * (times('off') / times('enforce') - 1)).toFixed(1) + '%')
}
