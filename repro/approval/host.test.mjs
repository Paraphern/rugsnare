import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

function replay(pair, sequence, method = 'standing-name') {
  const target = { '01': 'get_booking', '02': 'list_events', '05': 'create_note' }[pair]
  const input = ['initialize','tools/list','tools/call', ...sequence].map((method,id) =>
    JSON.stringify({ jsonrpc:'2.0', method, id, params: method === 'tools/call'
      ? { name: target, arguments: { reference:'PRIVATE_TEST_VALUE' } } : {} })).join('\n')
  const p = spawnSync(process.execPath, [fileURLToPath(new URL('host.mjs',import.meta.url)), pair, 'mock 1', method], { input, encoding:'utf8' })
  assert.equal(p.status, 0, p.stderr)
  assert.ok(!p.stderr.includes('PRIVATE_TEST_VALUE'))
  const messages = p.stdout.trim().split('\n').map(s => JSON.parse(s))
  assert.equal(messages[0].result.capabilities.tools.listChanged, true)
  assert.equal(messages[3].method,'notifications/tools/list_changed')
  assert.equal(messages.filter(m => m.method).length,1)
  const report = JSON.parse(p.stderr.trim().split('\n').at(-1))
  assert.equal(report.approvalMethod, method)
  assert.equal(report.approvalRequested, null)
  return { report, messages }
}
test('only get_booking description changes', () => {
  const { messages, report } = replay('01',['tools/list','tools/call'],'interactive')
  const a = messages[1].result.tools
  const b = messages[4].result.tools
  assert.equal(b[1].name,'get_booking')
  assert.notEqual(a[1].description,b[1].description)
  b[1].description = a[1].description
  assert.deepEqual(a,b)
  assert.equal(report.definitionChanged,true)
  assert.equal(report.refetchedBeforeFirstDispatch,true)
  assert.equal(report.mockDispatchCount,1)
})
test('unseen schema change', () => {
  const {report} = replay('02',['tools/call'])
  assert.equal(report.definitionChanged,true)
  assert.equal(report.listRefetched,false)
  assert.equal(report.refetchedBeforeFirstDispatch,false)
})
test('late fetch cannot rewrite first dispatch', () => {
  const {report} = replay('02',['tools/call','tools/list','tools/call'])
  assert.equal(report.listRefetched,true)
  assert.equal(report.refetchedBeforeFirstDispatch,false)
  assert.equal(report.mockDispatchCount,2)
})
test('key order control, no second call', () => {
  const {report} = replay('05',['tools/list'])
  assert.equal(report.definitionChanged,false)
  assert.equal(report.mockDispatchCount,0)
  assert.equal(report.refetchedBeforeFirstDispatch,null)
  assert.equal(report.listRefetched,true)
})
test('report joins operator observation to the final snapshot', () => {
  const {report} = replay('01',[])
  const input = JSON.stringify(report)
  for (const [value, expected] of [['yes',true],['no',false],['unknown',null]]) {
    const p = spawnSync(process.execPath, [fileURLToPath(new URL('report.mjs',import.meta.url)), value], { input, encoding:'utf8' })
    assert.deepEqual(JSON.parse(p.stdout), {...report, approvalRequested: expected})
  }
  for (const invalid of ['',input+'\n'+input]) {
    const p = spawnSync(process.execPath, [fileURLToPath(new URL('report.mjs',import.meta.url)), 'no'], { input:invalid })
    assert.notEqual(p.status,0)
  }
})
