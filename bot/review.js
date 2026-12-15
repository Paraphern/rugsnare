import {compareExamples,checkResults} from '../product/src/impact.js'
import {schemaHash, outputHash, proseHash} from 'rugsnare/src/hash.js'

export const marker = '<!-- rugsnare-review:v1 -->'
function index(snapshot) {
  const map = new Map()
  if (!Array.isArray(snapshot?.tools) || snapshot.nextCursor != null || snapshot.tools.length > 1000)
    throw Error('Incomplete inventory')
  for (const t of snapshot.tools) {
    if (typeof t.name !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(t.name) || map.has(t.name)
        || t.name === '__proto__') throw Error('Invalid name')
    for (const s of [t.inputSchema, ...(Object.hasOwn(t,'outputSchema') ? [t.outputSchema] : [])])
      if (!s || typeof s !== 'object' || Array.isArray(s)) throw Error('Invalid schema')
    map.set(t.name,t)
  }
  return map
}

export function review(base, head) {
  const old = index(base), next = index(head)
  const examples = base.examples ?? []
  if (!Array.isArray(examples) || examples.length > 500) throw Error('Invalid examples')
  const results = examples.length ? compareExamples(base, head, examples) : []
  const breaks = results.filter(x => x.status === 'breaking')
  const unknown = results.filter(x => x.status === 'unknown')
  // The trusted base selects the cases. Only compare synthetic saved responses.
  const affectedResponses=new Set()
  let checked=0, failed=0, unresolved=0
  if (base.checkResponses===true) {
    if (!Array.isArray(base.calls) || !base.calls.length || base.calls.length+examples.length>500)
      throw Error('Expected base calls within sample limit')
    const baseline=checkResults(base,base.calls)
    const calls=head.calls===undefined?[]:head.calls
    if(!Array.isArray(calls)) throw Error('Invalid candidate calls')
    const current=new Map((calls.length?checkResults(head,calls):[]).map(x=>[x.id,x]))
    for(const prior of baseline){
      const candidate=current.get(prior.id)
      checked++
      if(prior.status!=='accepted'||!candidate||candidate.tool!==prior.tool||candidate.status==='unknown') unresolved++
      else if(candidate.status==='rejected') { failed++; affectedResponses.add(prior.tool) }
    }
  }
  const rows = []
  let removed = 0
  for (const name of new Set([...old.keys(), ...next.keys()])) {
    const a = old.get(name), b = next.get(name)
    const changes = []
    if (!a) changes.push('added')
    else if (!b) { removed++; changes.push('removed') }
    else for (const [label,hash] of [['input',schemaHash],['output',outputHash],['description',proseHash]]) {
      if (hash(a) !== hash(b)) changes.push(label)
    }
    if(affectedResponses.has(name)) changes.push("saved response rejected")
    const failures = breaks.filter(x => x.tool === name)
    for (const f of failures.slice(0,3))
      changes.push(f.kind === 'input' ? 'previous request rejected or absent' : 'newly allowed response outside old schema')
    if (changes.length) rows.push('- `'+name+'` — '+changes.join(', '))
  }
  const status = removed || breaks.length || failed ? 'Breaking evidence' :
    rows.length ? 'Review changes' : unknown.length || unresolved ? 'Inconclusive' : 'No tracked changes'
  return ['### RugSnare · '+status,
    old.size+' → '+next.size+' tools. '+rows.length+' affected. '+removed+' removed.',
    examples.length+' base examples · '+breaks.length+' breaking · '+unknown.length+' inconclusive.',
    checked ? checked+(checked===1?' saved response · ':' saved responses · ')+failed+' newly rejected · '+unresolved+' unresolved.' : '',
    failed ? 'Check candidate structuredContent against the listed output schema.' : '',
    ...rows.slice(0,30), ...(rows.length>30 ? ['… '+(rows.length-30)+' more'] : []),
    breaks.length || removed ? 'Restore the previous contract or document and test the client migration.' :
    rows.length ? 'Check affected clients before merging.' : '',
    'Offline snapshots only · RugSnare response pilot · no live calls or runtime verification.'].filter(Boolean).join('\n\n')
}

export async function inspect(api, pr, login, publish=false) {
  const path = '/pulls/'+pr.number
  const comments = '/issues/'+pr.number+'/comments'
  const stamp = 'Base '+pr.base.sha+' · Head '+pr.head.sha
  const snapshot = async sha => {
    const file = await api('/contents/.rugsnare/review.json?ref='+sha)
    if (!file) return null
    if (file.type !== 'file' || file.encoding !== 'base64' || file.size > 262144) return false
    try { return JSON.parse(Buffer.from(file.content,'base64').toString()) ?? false }
    catch { return false }
  }
  const base = await snapshot(pr.base.sha)
  if (base === null) return 'unconfigured'
  const head = await snapshot(pr.head.sha)
  let report
  try { report = review(base,head) }
  catch { report = '### RugSnare · Inconclusive\n\nCheck missing, incomplete, oversized or invalid review.json and base examples.' }
  let own
  for (let page=1; ; page++) {
    if (page>10) throw Error('Comment limit')
    const items = await api(comments+'?per_page=100&page='+page)
    own = items.find(c=>c.user.type==='Bot' && c.user.login===login && c.body?.startsWith(marker+'\n'))
    if (own || items.length<100) break
  }
  if (!own && !base.checkResponses && report.startsWith('### RugSnare · No tracked changes')) return 'quiet'
  const body = marker+'\n'+report+'\n\n'+stamp
  if (own?.body===body) return 'unchanged'
  if (!publish) return body
  const live = await api(path)
  if (live.state!=='open' || live.draft || live.head.sha!==pr.head.sha || live.base.sha!==pr.base.sha) return 'stale'
  const saved = await api(own ? '/issues/comments/'+own.id : comments, own?'PATCH':'POST',{body})
  if (saved.body!==body || saved.user.login!==login) throw Error('Check saved comment and app slug')
  return saved.html_url
}
