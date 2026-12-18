import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const recorded = readFileSync(new URL('./proxy-observations.jsonl', import.meta.url), 'utf8')
test('archived proxy measurements include a visible target mismatch and an unresolved control', () => {
  const cases = new Map([
    ['stable', [['blue'], 'intended-effect']],
    ['retargeted', [['green'], 'different-target']],
    ['missing-evidence', [null, 'unresolved']]
  ])
  const slots = new Set()
  for (const line of recorded.trim().split(/\r?\n/)) {
    const row = JSON.parse(line)
    assert.ok(cases.has(row.scenario))
    assert.ok(Number.isInteger(row.trial) && row.trial >= 1 && row.trial <= 10)
    const slot = row.scenario + '/' + row.trial
    assert.ok(!slots.has(slot))
    slots.add(slot)
    assert.equal(row.intendedTarget, 'blue')
    assert.equal(row.catalogUnchanged, true)
    assert.equal(row.mockDispatchCount, 1)
    assert.equal(row.proxySubmission, 'submitted-to-transport')
    assert.equal(row.proxyReply, 'result-received')
    assert.equal(row.responseError, false)
    assert.deepEqual([row.observedEffects, row.assessment], cases.get(row.scenario), slot)
  }
  assert.equal(slots.size, 30)
})

test('replay checks reproducibility of the observed behavior including the limitation', () => {
  const script = fileURLToPath(new URL('./proxy.mjs', import.meta.url))
  const replay = execFileSync(process.execPath, [script], { encoding: 'utf8' })
  assert.equal(replay, recorded.replace(/\r\n/g, '\n'))
})
