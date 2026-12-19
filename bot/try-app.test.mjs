import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { consent } from './consent.js'
import { inspect } from './review.js'
import { summary } from './summary.js'
import { verify } from './verify-report.mjs'

const read = name => readFile(new URL('./try-app/'+name+'.json', import.meta.url), 'utf8')
const [original, edit, recovery] = await Promise.all(['public-base','renamed','restored'].map(read))
const base = JSON.parse(original)
const repo = { id: 11, full_name: 'fixture/public-review', private: false,
  visibility: 'public', fork: false, default_branch: 'main' }
const baseSha = 'a'.repeat(40)
const pr = { number: 12, state: 'open', draft: false, user: { type: 'User' },
  base: { repo, ref: 'main', sha: baseSha }, head: { repo, ref: 'trial', sha: 'b'.repeat(40) } }
const url = 'https://github.com/fixture/public-review/pull/12'

test('public samples opt into summaries only, keep the same caller and a visible recovery diff', () => {
  for (const raw of [original, edit, recovery]) {
    const file = JSON.parse(raw)
    assert.deepEqual(Object.keys(file).sort(), ['examples','publishReviewSummary','reviewPullRequests','tools'])
    assert.equal(file.reviewPullRequests, true)
    assert.equal(file.publishReviewSummary, true)
    assert.equal(consent(repo, pr, file), 'off')
    assert.deepEqual(file.examples, [{id:'one', tool:'greet', arguments:{name:'Ada'}}])
  }
  assert.notEqual(original, recovery)
  assert.deepEqual(JSON.parse(recovery), base)
})

test('no-comment discovery path gives 1/1 then 0/1 and rejects the previous head', async () => {
  let previous
  for (const [raw, char, status, broken] of [[edit,'b','breaking',1],[recovery,'c','unchanged',0]]) {
    const current = { ...pr, head: { ...pr.head, sha: char.repeat(40) } }
    const api = async (path, method = 'GET') => {
      assert.equal(method, 'GET')
      if (path === '/issues/12/comments?per_page=100&page=1') return []
      const files = new Map([[baseSha,original],[current.head.sha,raw]])
      const prefix = '/contents/.rugsnare/review.json?ref='
      assert.ok(path.startsWith(prefix))
      const value = files.get(path.slice(prefix.length))
      return { type:'file', encoding:'base64', size:Buffer.byteLength(value), content:Buffer.from(value).toString('base64') }
    }
    const body = await inspect(api,current,'fixture[bot]',false)
    if (!broken) assert.equal(body, 'quiet')
    const result = summary(repo,base,current,body)
    assert.deepEqual([result.status,result.broken,result.examples],[status,broken,1])
    assert.doesNotMatch(JSON.stringify(result),/Ada|greet|username/)
    const report = { ...result, scope: 'offline snapshots only', reviewer: 'RugSnare response pilot',
      checked_at: new Date(result.at).toISOString(), repository: repo.full_name, pull_request: current.number }
    assert.equal(verify(report,url,baseSha,current.head.sha).code,broken)
    if (previous) assert.equal(verify(previous,url,baseSha,current.head.sha).code,2)
    previous = report
    for (const flag of ['reviewPullRequests','publishReviewSummary']) {
      assert.equal(summary(repo,{...base,[flag]:false},current,body),null)
    }
  }
})
