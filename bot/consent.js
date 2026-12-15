// Scheduling a public comment is restricted to the operator's single demo.
// Other repositories can request a preview, never enable a write via PR content.
export function consent(repo, pr, config) {
  const name=repo.full_name
  if(typeof name!=='string'||!Number.isSafeInteger(repo.id)||repo.private!==false||
     repo.visibility!=='public'||repo.fork!==false||repo.archived||repo.disabled||
     /^modelcontextprotocol\//i.test(name)||pr.state!=='open'||pr.draft||pr.locked||
     pr.user?.type!=='User'||pr.head.repo?.id!==repo.id||pr.base.repo?.id!==repo.id||
     pr.base.ref!==repo.default_branch||!Number.isSafeInteger(pr.number)||pr.number<1||
     config?.reviewPullRequests!==true||config.publishReviewSummary!==true||
     config.publishReviewComment!==true||config.commentPilot?.repository!==name||
     config.commentPilot.pullRequest!==pr.number) return 'off'
  return name==='Paraphern/rugsnare-review-example'&&pr.number===1&&pr.head.ref==='example/rename'
    ? 'demo' : 'preview'
}

export async function freshConsent(api,repo,pr,configSha){
  if(!configSha)return false
  const current=await api('')
  if(current.id!==repo.id||current.full_name!==repo.full_name||current.default_branch!==repo.default_branch)return false
  const live=await api('/pulls/'+pr.number)
  if(live.base.sha!==pr.base.sha||live.head.sha!==pr.head.sha||live.number!==pr.number)return false
  const file=await api('/contents/.rugsnare/review.json?ref='+encodeURIComponent(current.default_branch))
  if(file?.type!=='file'||file.sha!==configSha||file.encoding!=='base64'||file.size>262144)return false
  try{return consent(current,live,JSON.parse(Buffer.from(file.content,'base64').toString()))==='demo'}
  catch{return false}
}
