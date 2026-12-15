import test from 'node:test'
import assert from 'node:assert/strict'
import {summary} from './summary.js'
import {review} from './review.js'
const repo={id:1,private:false,visibility:'public',fork:false,default_branch:'main',full_name:'tester/sample'}
const ref={repo,sha:'a'.repeat(40),ref:'main'}
const pr={number:1,head:ref,base:ref,state:'open',draft:false}
const base={reviewPullRequests:true,publishReviewSummary:true,tools:[{name:'hidden_tool',inputSchema:{type:'object'}}],examples:[{id:'one',tool:'hidden_tool',arguments:{value:'not-public'}}]}
test('no receipt without explicit public consent',()=>{
 for(const r of [{private:true},{visibility:'internal'},{fork:true},{full_name:'ModelContextProtocol/test'}])
   assert.equal(summary({...repo,...r},base,pr,'quiet'),null)
 for(const c of [{publishReviewSummary:false},{reviewPullRequests:false},{publishReviewSummary:'true'}])
   assert.equal(summary(repo,{...base,...c},pr,'quiet'),null)
 for(const p of [{draft:true},{head:{...ref,repo:{id:99}}},{state:'closed'}])
   assert.equal(summary(repo,base,{...pr,...p},'quiet'),null)
})
test('receipt omits names and values and distinguishes recovery',()=>{
 const r=summary(repo,base,pr,review(base,{tools:[]}))
 assert.equal(r.status,'breaking')
 assert.equal(r.broken,1)
 assert.doesNotMatch(JSON.stringify(r),/hidden_tool|not-public/)
 assert.equal(summary(repo,base,pr,'quiet').broken,0)
 assert.equal(summary(repo,base,pr,'invalid').status,'inconclusive')
})
