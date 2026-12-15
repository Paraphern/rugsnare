import {createHmac} from 'node:crypto'

export function summary(repo, config, pr, result) {
  if(repo.private!==false||repo.visibility!=='public'||repo.fork!==false||
     config.reviewPullRequests!==true||config.publishReviewSummary!==true||
     !pr.head.repo||pr.head.repo.id!==repo.id||pr.base.repo.id!==repo.id||
     pr.base.ref!==repo.default_branch||pr.draft||pr.state!=='open'||
     !/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repo.full_name)||
     repo.full_name.includes('..')||/^modelcontextprotocol\//i.test(repo.full_name)||
     !Number.isSafeInteger(pr.number)||result==='unconfigured')return null
  const head=pr.head.sha,base=pr.base.sha
  if(![head,base].every(x=>/^[a-f0-9]{40}$/.test(x)))return null
  const match=result.match(/^(\d+) base examples · (\d+) breaking · (\d+) inconclusive\./m)
  const calls=result.match(/^(\d+) saved responses? · (\d+) newly rejected · (\d+) unresolved\./m)
  const status=result==='quiet'||result.includes('### RugSnare · No tracked changes')?'unchanged':result.includes('### RugSnare · Breaking evidence')?'breaking':
    !match||Number(match[3])>0||Number(calls?.[3])>0?'inconclusive':'changed'
  return {head,base,status,examples:match?Number(match[1])+Number(calls?.[1]??0):result==='quiet'?(config.examples??[]).length:null,
    broken:match?Number(match[2])+Number(calls?.[2]??0):result==='quiet'?0:null,at:Date.now()}
}
export async function deliver(repo,pr,receipt){
  const path='/v1/'+repo.full_name+'/'+pr.number
  const body=JSON.stringify({...receipt,reviewer:'response-pilot'})
  const signature=createHmac('sha256',process.env.REPORT_KEY).update(path+'\n'+body).digest('hex')
  const res=await fetch('https://rugsnare-results.rugsnare.workers.dev'+path,{
    method:'PUT',redirect:'error',signal:AbortSignal.timeout(10000),body,
    headers:{'content-type':'application/json','x-rugsnare-signature':signature}})
  if(res.status!==204)throw Error('Report delivery failed')
}
