import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
import {test} from 'node:test'
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8')
const script=read('setup.html').split('<script>')[1].split('</script>')[0]
test('public setup: valid, ambiguous, missing, existing workflow, forbidden and incomplete',async()=>{
 const nodes={},node=id=>nodes[id]??={}
 let files=[{path:'tools.json',mode:'100644',size:256,sha:'example'}]
 const example=JSON.parse(read('../bot/review.json'))
 let count=0
 const fetch=async url=>{
   count++
   return {ok:true,json:async()=>url.includes('/git/trees/')?{tree:files}:url.includes('/git/blobs/')?{content:btoa(JSON.stringify(example))}:{default_branch:'main'}}
 }
 runInNewContext(script,{document:{getElementById:node},fetch,TextDecoder,atob,AbortSignal})
 const run=async(repo='owner/repo')=>{node('repo').value=repo; await node('form').onsubmit({preventDefault(){}});return node('result').hidden}
 node('editor').removeAttribute=()=>{}
 assert.equal(await run(),false)
 const yaml=new URL(node('editor').href).searchParams.get('value')
 assert.equal(yaml,read('../experiments/first-check/workflow.yml').trimEnd().replace('.rugsnare/review.json','tools.json')+"\n        with:\n          source: 'tools.json'\n")
 assert.equal(count,3)
 assert.equal(await run('modelcontextprotocol/test'),true)
 assert.equal(await run('owner/../test'),true)
 assert.equal(count,3)
 example.nextCursor='more'
 assert.equal(await run(),true)
 delete example.nextCursor
 files.push({path:'mcp-tools.json'})
 assert.equal(await run(),true)
 files.pop()
 files.push({path:'.github/workflows/rugsnare.yml'})
 assert.equal(await run(),true)
 files=[]
 assert.equal(await run(),true)
})
