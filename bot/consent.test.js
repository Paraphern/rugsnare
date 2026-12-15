import test from 'node:test'
import assert from 'node:assert/strict'
import {consent,freshConsent} from './consent.js'
const repo={id:5,full_name:'Paraphern/rugsnare-review-example',private:false,visibility:'public',fork:false,default_branch:'main'}
const pr={number:1,user:{type:'User'},head:{repo,ref:'example/rename',sha:'head'},base:{repo,ref:'main',sha:'base'},state:'open'}
const config={reviewPullRequests:true,publishReviewSummary:true,publishReviewComment:true,commentPilot:{repository:repo.full_name,pullRequest:1}}
test('a copied example or unspecified target never grants access',()=>{
 assert.equal(consent(repo,pr,config),'demo')
 for(const patch of [{publishReviewComment:false},{publishReviewComment:'true'},{commentPilot:null},{reviewPullRequests:false},{publishReviewSummary:false}])
  assert.equal(consent(repo,pr,{...config,...patch}),'off')
 for(const patch of [{locked:true},{draft:true},{user:{type:'Bot'}},{head:{repo:{id:99}}},{number:2}])
  assert.equal(consent(repo,{...pr,...patch},config),'off')
 const other={...repo,full_name:'other/example'}
 assert.equal(consent(other,pr,config),'off')
 assert.equal(consent(other,pr,{...config,commentPilot:{repository:other.full_name,pullRequest:1}}),'preview')
 assert.equal(consent({...other,full_name:'modelcontextprotocol/example'},pr,{...config,commentPilot:{repository:'modelcontextprotocol/example',pullRequest:1}}),'off')
})
test('recheck exact config, owner choice and PR head before writing',async()=>{
 let value=config,live=pr,sha='approved'
 const api=async p=>!p?repo:p.startsWith('/pulls/')?live:{sha,type:'file',size:200,encoding:'base64',content:Buffer.from(JSON.stringify(value)).toString('base64')}
 const ok=()=>freshConsent(api,repo,pr,'approved')
 assert.equal(await ok(),true)
 value={...config,publishReviewComment:false}
 assert.equal(await ok(),false)
 value=config;sha='changed'
 assert.equal(await ok(),false)
 sha='approved';live={...pr,head:{...pr.head,sha:'changed'}}
 assert.equal(await ok(),false)
})
