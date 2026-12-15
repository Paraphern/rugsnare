import {sign} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {inspect} from './review.js'
const {APP_ID, APP_KEY_FILE, APP_SLUG, REPO, PUBLISH} = process.env
if (!/^[0-9]+$/.test(APP_ID??'') || !/^[a-z0-9-]+$/.test(APP_SLUG??'') ||
    !/^[\w-]+\/[\w.-]+$/.test(REPO??'') || REPO.split('/').includes('..')) throw Error('Check app configuration')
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
  const prefix='/repos/'+REPO
  const installation = await request(jwt,prefix+'/installation')
  if (installation.app_slug!==APP_SLUG) throw Error('App slug mismatch')
  const {token}=await request(jwt,'/app/installations/'+installation.id+'/access_tokens','POST',{
    repositories:[REPO.split('/')[1]],permissions:{contents:'read',pull_requests:'write'}})
  const api=(path,...args)=>request(token,prefix+path,...args)
  for(let page=1; ; page++) {
    const prs=await api('/pulls?state=open&per_page=100&page='+page)
    for(const pr of prs) if (!pr.draft) {
      try {
        const result = await inspect(api,pr,APP_SLUG+'[bot]',PUBLISH==='yes')
        console.log(pr.number,result)
        if (PUBLISH==='yes' && result?.startsWith('https://')) return
      }
      catch(e) { console.error(pr.number,e.message); process.exitCode=1; if (PUBLISH==='yes') return }
    }
    if(prs.length<100) break
  }
}
await run()
