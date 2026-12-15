import {readFileSync,statSync} from 'node:fs'
import {review} from './review.js'
const files=process.argv.slice(2)
function read(path){
 if(statSync(path).size>262144)throw Error()
 return JSON.parse(readFileSync(path,'utf8'))
}
try{
 if(files.length!==0&&files.length!==2)throw Error()
 const base=files.length?read(files[0]):read(new URL('./review.json',import.meta.url))
 const head=files.length?read(files[1]):structuredClone(base)
 if(!files.length){
   base.checkResponses=true
   base.tools[0].outputSchema=head.tools[0].outputSchema={type:'object',required:['message'],properties:{message:{type:'string'}}}
   base.calls=[{id:'one',tool:'greet',result:{content:[],structuredContent:{message:'Hello'}}}]
   head.calls=[{id:'one',tool:'greet',result:{content:[]}}]
 }
 const body=review(base,head)
 console.log(body)
 if(!files.length) console.log('\n---\n\n'+review(base,base))
 else if(body.startsWith('### RugSnare · Breaking evidence'))process.exitCode=1
 else if(/ · [1-9][0-9]* (?:inconclusive|unresolved)\./.test(body))process.exitCode=2
 else if(body.startsWith('### RugSnare · Review changes'))process.exitCode=3
}catch{
 console.error('Cannot preview. Supply two complete JSON snapshots, each at most 256 KiB, or no arguments for the demo.')
 process.exitCode=2
}
