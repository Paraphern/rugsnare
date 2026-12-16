import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHmac } from 'node:crypto'
import { review } from './review.js'
import { summary } from './summary.js'
import worker from './receipt-worker.mjs'
import { check, verify } from './verify-report.mjs'

const repo = { id: 1, private: false, visibility: 'public', archived: false, fork: false, default_branch: 'main', full_name: 'fixture/demo' }
const base = 'a'.repeat(40), head = 'b'.repeat(40)
const pr = { number: 1, state: 'open', draft: false, base: { repo, ref: 'main', sha: base }, head: { repo, sha: head } }
const url = 'https://github.com/fixture/demo/pull/1'
const fixture = JSON.parse(await readFile(new URL('./review.json', import.meta.url)))
const config = { ...fixture, reviewPullRequests: true, publishReviewSummary: true }

// Exercise the pilot formatter and receipt worker without a GitHub installation or external I/O.
async function receipt(candidate) {
  const result = summary(repo, config, pr, review(config, candidate))
  const path = '/v1/fixture/demo/1'
  const body = JSON.stringify({ ...result, reviewer: 'response-pilot' })
  let saved
  const env = { REPORT_KEY: 'test-only', REPORTS: { put: async (_, value) => { saved = JSON.parse(value) } } }
  const signature = createHmac('sha256', env.REPORT_KEY).update(path+'\n'+body).digest('hex')
  const response = await worker.fetch(new Request('https://example.invalid'+path, {
    method: 'PUT', body, headers: { 'content-length': String(body.length), 'x-rugsnare-signature': signature }
  }), env)
  assert.equal(response.status, 204)
  return saved
}

test('RugSnare rename, restoration, description-only edit and removal', async () => {
  const edit = structuredClone(fixture)
  edit.tools[0].inputSchema = { type: 'object', required: ['username'], properties: { username: { type: 'string' } } }
  const prose = structuredClone(fixture)
  prose.tools[0].description += '!'
  for (const [candidate, expected] of [[edit,1], [fixture,0], [prose,3], [{ tools: [] },1]]) {
    const verdict = verify(await receipt(candidate), url, base, head)
    assert.equal(verdict.code, expected)
    assert.doesNotMatch(verdict.message, /Ada|greet|username/)
  }
})

test('old, inconsistent, empty and inconclusive results cannot pass', async () => {
  const report = await receipt(fixture)
  const now = Date.parse(report.checked_at)
  for (const change of [{ base: head }, { head: base }, { pull_request: 2 }, { repository: 'other/demo' },
    { checked_at: 'invalid' }, { reviewer: 'other' }, { status: 'inconclusive' }, { status: 'unknown' },
    { examples: 0 }, { broken: 1 }, { broken: null }, { broken: -1 }, { examples: 501 }]) {
    assert.equal(verify({ ...report, ...change }, url, base, head, now).code, 2)
  }
  for (const time of [now-1, now+86400000]) assert.equal(verify(report, url, base, head, time).code, 2)
  assert.equal(verify({ ...report, status: 'breaking', broken: 0, examples: 0 }, url, base, head).code, 1)
})

test('public lookup checks eligibility before asking the result service', async () => {
  const report = await receipt(fixture)
  const requests = []
  const stub = async (endpoint, opts) => {
    requests.push(endpoint)
    assert.equal(opts.redirect, 'error')
    assert.equal(opts.credentials, 'omit')
    assert.equal(opts.headers.Authorization, undefined)
    return Response.json(requests.length === 1 ? pr : report)
  }
  assert.equal((await check([url], stub)).code, 0)
  assert.deepEqual(requests, ['https://api.github.com/repos/fixture/demo/pulls/1', 'https://rugsnare-results.rugsnare.workers.dev/v1/fixture/demo/1'])
  for (const change of [{ state: 'closed' }, { draft: true }, { head: null }, { base: { ...pr.base, repo: { ...repo, private: true } } }]) {
    let calls = 0
    assert.equal((await check([url], async () => { calls++; return Response.json({ ...pr, ...change }) })).code, 2)
    assert.equal(calls, 1)
  }
  for (const value of ['https://github.com/modelcontextprotocol/demo/pull/1', url+'?token=redacted', 'https://example.invalid/o/r/pull/1']) {
    await assert.rejects(check([value], () => assert.fail()), /public GitHub PR/)
  }
})

test('404 and access limits do not turn into a verdict', async () => {
  const missing = async endpoint => endpoint.startsWith('https://api.github.com/') ? Response.json(pr) : new Response(null, { status: 404 })
  await assert.rejects(check([url], missing), /No current report/)
  await assert.rejects(check([url], async () => new Response(null, { status: 403 })), /access limited/)
})

test('offline CLI compares both SHAs without a network request', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { spawnSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const dir = await mkdtemp(join(tmpdir(), 'report-'))
  try {
    const file = join(dir, 'report.json')
    const cli = fileURLToPath(new URL('./verify-report.mjs', import.meta.url))
    const run = (a,b) => spawnSync(process.execPath, [cli,'--offline',file,url,a,b], {encoding:'utf8',timeout:5000})
    await writeFile(file, JSON.stringify(await receipt(fixture)))
    assert.equal((await check(['--offline',file,url,base,head], () => assert.fail())).code, 0)
    assert.equal(run(base,head).status, 0)
    assert.equal(run(base,base).status, 2)
    assert.equal(run(head,head).status, 2)
    await writeFile(file, 'invalid synthetic input')
    const invalid = run(base,head)
    assert.equal(invalid.status, 2)
    assert.doesNotMatch(invalid.stderr, /synthetic input/)
  } finally { await rm(dir, {recursive:true,force:true}) }
})
