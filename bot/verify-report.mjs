import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const usage = 'Use a public GitHub PR URL, or --offline REPORT.json PR_URL BASE_SHA HEAD_SHA'
const sha = x => typeof x === 'string' && /^[a-f0-9]{40}$/.test(x)
const count = x => Number.isInteger(x) && x >= 0 && x <= 500
function target(url) {
  const match = /^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,100})\/pull\/([1-9]\d{0,8})\/?$/i.exec(url)
  if (!match || match[2] === '.' || match[2].includes('..') || match[1].toLowerCase() === 'modelcontextprotocol') throw Error(usage)
  return { repo: match[1] + '/' + match[2], number: Number(match[3]) }
}

const incomplete = message => ({ code: 2, message })
export function verify(report, url, base, head, now = Date.now()) {
  const { repo, number } = target(url)
  if (!sha(base) || !sha(head) || !sha(report?.base) || !sha(report?.head) ||
      report.scope !== 'offline snapshots only' ||
      !['RugSnare response pilot', 'RugSnare 1.7.2'].includes(report.reviewer))
    return incomplete('Unrecognized report or commit IDs.')
  if (typeof report.repository !== 'string' || report.repository.toLowerCase() !== repo.toLowerCase() ||
      number !== report.pull_request) return incomplete('Different repository or PR.')
  if (report.base !== base || report.head !== head)
    return incomplete('Commit mismatch. Wait for a new check and compare both SHAs again.')
  const stamp = Date.parse(report.checked_at)
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString() !== report.checked_at ||
      stamp > now || now - stamp >= 86400000) return incomplete('Invalid time or expired report. Check the clock and retry.')
  const { status, examples, broken } = report
  if (status === 'inconclusive') return incomplete('Inconclusive. Check snapshot completeness and examples.')
  if (!['unchanged','changed','breaking'].includes(status) || !count(examples) || !count(broken) ||
      broken > examples || (broken && status !== 'breaking')) return incomplete('Inconsistent status or counts.')
  // Removing a tool can be breaking even if no saved example exercises it.
  const label = status + ' | ' + broken + '/' + examples + ' broken | ' + report.checked_at
  if (status === 'breaking') return { code: 1, message: label }
  if (status === 'changed') return { code: 3, message: label + ' | Review the changes.' }
  if (!examples) return incomplete('Unchanged but no examples tested.')
  return { code: 0, message: label }
}

async function get(url, source, request) {
  const response = await request(url, {
    redirect: 'error', signal: AbortSignal.timeout(20000), credentials: 'omit',
    headers: { Accept: 'application/json', 'User-Agent': 'RugSnare-public-report-check' }
  })
  if (response.status === 404 && source === 'Report')
    throw Error('No current report. Check opt-in flags, PR eligibility and the next scheduled run.')
  if (response.status === 403 || response.status === 429)
    throw Error(source + ' access limited. Retry later or use --offline.')
  if (!response.ok) throw Error(source + ' HTTP ' + response.status)
  return response.json()
}

export async function check(args, request = fetch) {
  if (args.length === 5 && args[0] === '--offline') {
    const [, file, url, base, head] = args
    const report = JSON.parse(await readFile(file, 'utf8'))
    return verify(report, url, base, head)
  }
  if (args.length !== 1) throw Error(usage)
  const [url] = args
  const { repo, number } = target(url)
  const pr = await get('https://api.github.com/repos/' + repo + '/pulls/' + number, 'GitHub', request)
  const r = pr.base?.repo
  if (r?.private !== false || r.visibility !== 'public' || r.fork !== false || r.archived !== false ||
      !Number.isSafeInteger(r.id) || pr.head?.repo?.id !== r.id || pr.number !== number ||
      r.full_name?.toLowerCase() !== repo.toLowerCase() || pr.base.ref !== r.default_branch ||
      pr.state !== 'open' || pr.draft !== false || !sha(pr.base.sha) || !sha(pr.head.sha))
    return incomplete('Use an open, non-draft PR in the same public test repository targeting its default branch.')
  const report = await get('https://rugsnare-results.rugsnare.workers.dev/v1/' + repo + '/' + number, 'Report', request)
  return verify(report, url, pr.base.sha, pr.head.sha)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await check(process.argv.slice(2))
    console.log(result.message)
    process.exitCode = result.code
  } catch (error) {
    console.error(error.message === usage || /^(GitHub|Report) (access limited|HTTP)|^No current report\./.test(error.message)
      ? error.message : 'Cannot verify report. Check the connection or local JSON.')
    process.exitCode = 2
  }
}
