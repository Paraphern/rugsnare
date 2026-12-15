import {execFileSync} from 'node:child_process'
import {appendFileSync,readFileSync} from 'node:fs'
import {generateExamples} from '../../product/src/impact.js'
import {review} from './review.mjs'
const limit=262144
function parse(bytes){
 if(bytes.length>limit)throw Error()
 const x=JSON.parse(bytes)
 if(!Array.isArray(x.tools)||x.tools.length>1000||x.nextCursor!=null)throw Error()
 return x
}
function snapshot(sha,path){
 if(!/^[a-f0-9]{40}$/.test(sha))throw Error()
 const git=(...args)=>execFileSync('git',args,{maxBuffer:limit,stdio:['ignore','pipe','pipe']})
 const ref=sha+':'+path
 if(Number(git('cat-file','-s',ref))>limit)throw Error()
 return parse(git('cat-file','blob',ref))
}
function run(){
 const args=process.argv.slice(2)
 let base,head
 if(args.length===0&&!process.env.GITHUB_ACTIONS){
   base=parse(readFileSync(new URL('../../bot/review.json',import.meta.url)))
   head=structuredClone(base)
   head.tools[0].inputSchema={type:'object',properties:{username:{type:'string'}},required:['username']}
 }else{
   if(args.length!==2)throw Error()
   const path='.rugsnare/review.json'
   base=snapshot(args[0],path)
   head=snapshot(args[1],path)
 }
 if(!base.tools.length)throw Error()
 review(base,base)
 let note='',partial=false
 if(base.examples===undefined){
   const examples=[]
   let covered=0
   for(const tool of base.tools){
     if(examples.length>=500)break
     const sample=generateExamples({tools:[tool]}).examples.slice(0,Math.min(16,500-examples.length))
     if(sample.length)covered++
     examples.push(...sample)
   }
   base.examples=examples
   partial=covered<base.tools.length
   note='\n\nSynthetic inputs cover '+covered+' of '+base.tools.length+' base tools.'
 }else if(!base.examples.length&&!base.checkResponses)partial=true
 const body=review(base,head)
 const unknown=partial||/ · [1-9]\d* (inconclusive|unresolved)\./.test(body)
 const report=body+note+(unknown?'\n\nIncomplete coverage. Inspect the snapshots.':'')
 console.log(report)
 if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,report+'\n')
 return body.startsWith('### RugSnare · Breaking evidence')?1:unknown?2:0
}
try{process.exitCode=run()}catch{
 console.error('Snapshot check incomplete. Check commit IDs, fetch depth and both .rugsnare/review.json files (256 KiB maximum).')
 process.exitCode=2
}
