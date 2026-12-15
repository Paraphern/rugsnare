import {summary,deliver} from './summary.js'
import {sign} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {inspect} from './review.js'
const {APP_ID, APP_KEY_FILE, APP_SLUG} = process.env
if (!/^[0-9]+$/.test(APP_ID??'') || !/^[a-z0-9-]+$/.test(APP_SLUG??'') ) throw Error('Check app configuration')
const enc = obj => Buffer.from(JSON.stringify(obj)).toString('base64url')
async function run() {
  const now = Math.floor(Date.now()/1000)
  const data = enc({alg:'RS256',typ:'JWT'})+'.'+enc({iat:now-60,exp:now+480,iss:APP_ID})
  const jwt = data+'.'+sign('RSA-SHA256',Buffer.from(data),readFileSync(APP_KEY_FILE)).toString('base64url')
  async function request(token,path,method='GET',body) {
    const res = await fetch('https://api.github.com'+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json'},
      body:JSON.stringify(body)})
    if (res.status===404 && path.includes('/contents/')) return null
    if (!res.ok) throw Error('GitHub HTTP '+res.status)
    return res.json()
  }
  const stats={selected:0,configured:0,delivered:0,checked:0,flagged:0,errors:0}
  const scan=async(i,r)=>{
    if(r.archived||r.disabled||r.fork||!Number.isSafeInteger(r.id)||
      !/^[\w-]+\/[\w.-]+$/.test(r.full_name)||r.full_name.includes('..')||
      r.owner.id!==i.account.id||r.owner.login.toLowerCase()==='modelcontextprotocol')return
    stats.selected++
    const {token}=await request(jwt,'/app/installations/'+i.id+'/access_tokens','POST',{
      repository_ids:[r.id],permissions:{contents:'read',pull_requests:'read'}})
    const api=path=>request(token,'/repos/'+r.full_name+path)
    const file=await api('/contents/.rugsnare/review.json?ref='+encodeURIComponent(r.default_branch))
    if(!file||file.type!=='file'||file.encoding!=='base64'||file.size>262144)return
    const config=JSON.parse(Buffer.from(file.content,'base64').toString())
    if(config.reviewPullRequests!==true||!Array.isArray(config.tools))return
    stats.configured++
    const prs=await api('/pulls?state=open&sort=updated&direction=desc&per_page=20&base='+encodeURIComponent(r.default_branch))
    for(const pr of prs){
      if(pr.draft||pr.base.ref!==r.default_branch||pr.head.repo?.id!==r.id||
        !(Date.parse(pr.created_at)>=Date.parse(i.created_at)))continue
      const result=await inspect(path=>path.startsWith('/issues/')?[]:api(path),pr,APP_SLUG+'[bot]',false)
      stats.checked++
      if(config.publishReviewSummary===true&&r.private===false&&r.visibility==='public'){
        const current=await api('')
        if(current.id===r.id&&current.full_name===r.full_name&&current.default_branch===r.default_branch){
          const live=await api('/pulls/'+pr.number)
          const receipt=summary(current,config,live,result)
          if(receipt&&receipt.base===pr.base.sha&&receipt.head===pr.head.sha){
            await deliver(current,live,receipt)
            stats.delivered++
            // Authorize only the designated public demonstration PR.
            if(current.full_name==='Paraphern/rugsnare-review-example' && live.number===1 &&
               config.publishReviewComment===true && live.head.ref==='example/rename' &&
               !live.locked && !live.user?.type?.includes('Bot')){
              const {token:writer}=await request(jwt,'/app/installations/'+i.id+'/access_tokens','POST',{
                repository_ids:[r.id],permissions:{pull_requests:'write'}})
              const scoped=async(path,method,payload)=>{
                if(!method)return api(path)
                if(!(method==='POST' && path==='/issues/1/comments' ||
                     method==='PATCH' && /^\/issues\/comments\/\d+$/.test(path)))throw Error('Unexpected route')
                const fresh=await api('')
                const check=await api('/pulls/1')
                if(fresh.id!==r.id||fresh.private!==false||fresh.visibility!=='public'||
                   fresh.full_name!==r.full_name||fresh.default_branch!==live.base.ref||
                   check.base.sha!==live.base.sha||check.head.sha!==live.head.sha||
                   check.head.repo?.id!==r.id||check.locked||check.draft||check.state!=='open')throw Error('Stale PR')
                return request(writer,'/repos/'+r.full_name+path,method,payload)
              }
              console.log('Example review',await inspect(scoped,live,APP_SLUG+'[bot]',true))
            }
          }
        }
      }
      if(result.startsWith('<!--')&&!result.includes('### RugSnare · No tracked changes')){
        stats.flagged++
        console.log('Review needed',r.id,pr.number,pr.head.sha)
      }
    }
  }
  for(let page=1;page<=10;page++){
    const items=await request(jwt,'/app/installations?per_page=100&page='+page)
    for(const i of items){
      if(i.suspended_at||i.app_slug!==APP_SLUG||i.repository_selection!=='selected'||
        i.account.login.toLowerCase()==='modelcontextprotocol')continue
      try{
        const {token}=await request(jwt,'/app/installations/'+i.id+'/access_tokens','POST',{permissions:{metadata:'read'}})
        for(let n=1;n<=10;n++){
          const {repositories}=await request(token,'/installation/repositories?per_page=100&page='+n)
          for(const r of repositories){
            try{await scan(i,r)}catch{stats.errors++}
          }
          if(repositories.length<100)break
        }
      }catch{stats.errors++}
    }
    if(items.length<100)break
  }
  console.log(JSON.stringify(stats))
  if(stats.errors)process.exitCode=1
}
await run()
