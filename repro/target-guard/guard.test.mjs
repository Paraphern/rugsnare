import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const local = name => fileURLToPath(new URL(name, import.meta.url))
const recorded = () => readFileSync(local('observations.jsonl'), 'utf8').replace(/\r\n/g, '\n')
const cases = new Map([
  ['stable', [['result'], ['blue']]],
  ['renamed-label', [['result'], ['blue']]],
  ['changed-context', [['target-changed'], []]],
  ['changed-argument', [['target-changed'], []]],
  ['changed-both', [['target-changed'], []]],
  ['missing-argument', [['target-missing'], []]],
  ['reapproved', [['target-changed', 'result'], ['green']]],
  ['once-replay', [['result', 'target-consumed'], ['blue']]],
  ['unavailable-context', [['target-unavailable'], []]],
  ['observe', [['result'], ['green']]],
  ['missing-evidence', [['result'], null]]
])

test('each condition has ten complete trials with the expected decision and independent effect', () => {
  const slots = new Set()
  for (const line of recorded().trim().split('\n')) {
    const row = JSON.parse(line)
    assert.ok(cases.has(row.scenario))
    assert.ok(Number.isInteger(row.trial) && row.trial >= 1 && row.trial <= 10)
    const slot = row.scenario + '/' + row.trial
    assert.ok(!slots.has(slot), slot)
    slots.add(slot)
    const [responses, observedEffects] = cases.get(row.scenario)
    const dispatched = responses.includes('result') ? 1 : 0
    const warn = row.scenario === 'observe'
    assert.deepEqual(row, {
      scenario: row.scenario, trial: row.trial, targetMode: warn ? 'observe' : 'enforce',
      responses, mockDispatchCount: dispatched, observedEffects,
      evidence: observedEffects === null ? 'unresolved' : 'observed',
      submitted: dispatched, warnings: warn ? ['target-changed'] : []
    }, slot)
  }
  assert.equal(slots.size, cases.size * 10)
})

test('fresh stdio replay reproduces every archived row', () => {
  const replay = execFileSync(process.execPath, [local('run.mjs')], { encoding: 'utf8', timeout: 120000 })
  assert.equal(replay, recorded())
})

test('the mock itself refuses absent, ambiguous and unknown IDs without a default workspace', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'rs-server-'))
  try {
    const ids = [undefined, ['blue'], 'unknown']
    const input = ids.map((workspaceId, id) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call',
      params: { name: 'mark_processed', arguments: { item: 'ITEM-1', workspaceId } } })).join('\n') + '\n'
    const replies = execFileSync(process.execPath, [local('server.mjs')], { cwd, input, encoding: 'utf8' })
    assert.deepEqual(replies.trim().split('\n').map(line => JSON.parse(line).error.code), ids.map(() => -32602))
    for (const filename of ['blue.marker', 'green.marker']) assert.equal(existsSync(join(cwd, filename)), false)
  } finally { rmSync(cwd, { force: true, recursive: true }) }
})
