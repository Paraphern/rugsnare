import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {review} from '../../bot/review.js'
import {summary} from '../../bot/summary.js'
const read=file=>JSON.parse(readFileSync(file,'utf8'))
// Regression direction: known good workaround as reference, original responses as candidate.
const base={...read('tools.json'),checkResponses:true,calls:read('after.json'),
  reviewPullRequests:true,publishReviewSummary:true}
const repo={id:1,full_name:'fixture/example',private:false,visibility:'public',fork:false,default_branch:'main'}
const ref={repo,ref:'main',sha:'a'.repeat(40)}
const pr={number:1,base:ref,head:{...ref,sha:'b'.repeat(40)},draft:false,state:'open'}
for(const [file,status,broken] of [['before.json','breaking',6],['after.json','unchanged',0]]){
  const body=review(base,{tools:base.tools,calls:read(file)})
  const receipt=summary(repo,base,pr,body)
  assert.deepEqual([receipt.status,receipt.examples,receipt.broken],[status,7,broken])
  console.log(file,receipt.status,receipt.broken,'/',receipt.examples)
}
