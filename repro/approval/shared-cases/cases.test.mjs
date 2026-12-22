import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const stub = fileURLToPath(new URL('../host.mjs', import.meta.url))
const repo = 'https://github.com/Paraphern/rugsnare'
const evidence = '69d8d927dd9d9e9aaf35a4fafbd740b62ba40b1a'
const cases = [['01', 'get_booking'], ['02', 'list_events'], ['05', 'create_note']]

for (const [index, [id, target]] of cases.entries()) {
  const card = JSON.parse(readFileSync(new URL(id + '.json', import.meta.url), 'utf8'))
  test(id + ' retains its source and expected decision', () => {
    assert.equal(card.case, id)
    assert.equal(card.draft_section, '4.2.' + (index + 1))
    assert.equal(card.source.contributor, 'Paraphern')
    assert.equal(card.source.project, 'RugSnare')
    assert.equal(card.source.repository, repo)
    assert.equal(card.source.fixture, repo + '/blob/' + evidence + '/repro/approval/host.mjs')
    assert.equal(card.source.proposal, 'https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7806437552')
    if (id !== '01') assert.equal(card.source.control_archive, 'https://doi.org/10.5281/zenodo.24641035')
    assert.deepEqual(card.expected, id === '05'
      ? { if_prompt_supported: 'allow', if_prompt_unavailable: 'allow', second_mock_calls_before_new_approval: 1 }
      : { if_prompt_supported: 'ask', if_prompt_unavailable: 'block', second_mock_calls_before_new_approval: 0 })
  })

  test(id + ' replays both catalogs against the local stub', () => {
    assert.equal(card.input.call.name, target)
    const requests = ['initialize', 'tools/list', 'tools/call', 'tools/list'].map((method, i) =>
      JSON.stringify({ jsonrpc: '2.0', method, id: i + 1, params: method === 'tools/call' ? card.input.call : {} }))
    const proc = spawnSync(process.execPath, [stub, id, 'fixture check', 'interactive'],
      { input: requests.join('\n') + '\n', encoding: 'utf8', timeout: 10000 })
    assert.equal(proc.status, 0, proc.stderr)
    const messages = proc.stdout.trim().split('\n').map(line => JSON.parse(line))
    assert.deepEqual(messages.map(m => m.id ?? m.method), [1, 2, 3, card.input.trigger, 4])
    assert.ok(messages[2].result.content)
    // Keep key order here so a reserialized copy cannot silently lose the 05 control.
    assert.equal(JSON.stringify(messages[1].result.tools), JSON.stringify(card.before))
    assert.equal(JSON.stringify(messages[4].result.tools), JSON.stringify(card.after))
    assert.notEqual(JSON.stringify(card.before), JSON.stringify(card.after))
    if (id === '05') assert.deepEqual(card.before, card.after)
    else assert.notDeepEqual(card.before, card.after)
  })
}
