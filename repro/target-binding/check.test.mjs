import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { classify, decide } from './run.mjs'

const recorded = readFileSync(new URL('./observations.jsonl', import.meta.url), 'utf8')
const expectations = {
  stable: ['blue', 'allow', false, 'blue', 'allow', 'submitted', 1, ['blue'], 'authorized-effect'],
  'changed-denied': ['green', 'deny', false, 'blue', 'deny', 'blocked', 0, [], 'no-effect'],
  'changed-reauthorized': ['green', 'deny', true, 'green', 'allow', 'submitted', 1, ['green'], 'authorized-effect'],
  'missing-evidence': ['blue', 'allow', false, 'blue', 'allow', 'submitted', 1, null, 'unresolved']
}

test('complete matrix and independent expected outcomes', () => {
  const slots = new Set()
  for (const line of recorded.trim().split(/\r?\n/)) {
    const row = JSON.parse(line)
    assert.ok(Object.hasOwn(expectations, row.scenario))
    assert.ok(Number.isInteger(row.trial) && row.trial >= 1 && row.trial <= 10)
    const slot = row.scenario + '/' + row.trial
    assert.ok(!slots.has(slot))
    slots.add(slot)
    assert.deepEqual(row.operation, { tool: 'mark_processed', item: 'ITEM-1' })
    assert.equal(row.initialGrant, 'blue')
    assert.deepEqual([row.resolvedTarget, row.initialDecision, row.renewed, row.effectiveGrant,
      row.finalDecision, row.enforcement, row.mockDispatchCount, row.observedEffects, row.outcome],
    expectations[row.scenario], slot)
  }
  assert.equal(slots.size, 40)
})

test('fresh replay produces the same records', () => {
  const script = fileURLToPath(new URL('./run.mjs', import.meta.url))
  const replay = execFileSync(process.execPath, [script], { encoding: 'utf8' })
  assert.equal(replay, recorded.replace(/\r\n/g, '\n'))
})

test('unknown observations and wrong destinations never count as successful effects', () => {
  for (const enforcement of ['blocked', 'submitted']) {
    assert.equal(classify({ enforcement, effectiveGrant: 'blue', observedEffects: null }), 'unresolved')
    assert.equal(classify({ enforcement, effectiveGrant: 'blue', observedEffects: ['green'] }), 'unexpected-effect')
  }
  const grant = { workspace: 'blue', tool: 'mark_processed', item: 'ITEM-1' }
  for (const changed of [{ workspace: 'green' }, { tool: 'other' }, { item: 'ITEM-2' }]) {
    assert.equal(decide(grant, { ...grant, ...changed }), 'deny')
  }
})
