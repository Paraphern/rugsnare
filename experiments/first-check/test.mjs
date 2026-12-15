import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,mkdirSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync,spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
test('compare real local Git objects and fail closed',t=>{
 const cwd=mkdtempSync(join(tmpdir(),'rs-check-'))
 t.after(()=>rmSync(cwd,{recursive:true,force:true}))
 const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim()
 git('init','-q')
 mkdirSync(join(cwd,'.rugsnare'))
 const file=join(cwd,'.rugsnare/review.json')
 function commit(x){
   writeFileSync(file,typeof x==='string'?x:JSON.stringify(x))
   git('add','.rugsnare/review.json')
   git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture')
   return git('rev-parse','HEAD')
 }
 const x=JSON.parse(readFileSync(new URL('../../bot/review.json',import.meta.url)))
 delete x.examples
 const base=commit(x)
 const summary=join(cwd,'summary')
 function check(a,b,code,pattern){
   const r=spawnSync(process.execPath,[fileURLToPath(new URL('check.mjs',import.meta.url)),a,b],{cwd,encoding:'utf8',env:{PATH:process.env.PATH,GITHUB_ACTIONS:'true',GITHUB_STEP_SUMMARY:summary}})
   assert.equal(r.status,code,r.stderr+r.stdout)
   if(pattern)assert.match(r.stdout,pattern)
 }
 check(base,base,0,/cover 1 of 1/)
 const changed=commit(JSON.stringify(x).replaceAll('"name":{"type"', '"username":{"type"').replace('["name"]','["username"]'))
 check(base,changed,1,/Breaking evidence/)
 check(base,commit(x),0,/No tracked changes/)
 check(base,commit({tools:[]}),1,/1 removed/)
 check(base,commit({...x,nextCursor:'more'}),2)
 check(base,commit('{'),2)
 check(base,commit(' '.repeat(262145)),2)
 check('HEAD',base,2)
 check(base,'0'.repeat(40),2)
 assert.match(readFileSync(summary,'utf8'),/Breaking evidence/)
})
test('discover RPC tools, pin the base path and avoid ambiguous setup', t=>{
 const cwd=mkdtempSync(join(tmpdir(),'rs-setup-'))
 t.after(()=>rmSync(cwd,{recursive:true,force:true}))
 const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim()
 const run=(file,...args)=>spawnSync(process.execPath,[fileURLToPath(new URL(file,import.meta.url)),...args],{cwd,encoding:'utf8',env:{PATH:process.env.PATH}})
 git('init','-q')
 function commit(){
   git('add','.')
   git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture')
   return git('rev-parse','HEAD')
 }
 const x=JSON.parse(readFileSync(new URL('../../bot/review.json',import.meta.url)))
 const save=()=>writeFileSync(join(cwd,'tools.json'),JSON.stringify({jsonrpc:'2.0',id:1,result:x}))
 save()
 const base=commit()
 const plan=run('setup.mjs')
 assert.equal(plan.status,0)
 assert.match(plan.stdout,/source: 'tools.json'/)
 assert.doesNotMatch(plan.stdout,/Ada|write-all|contents: write/)
 assert.equal(git('status','--porcelain'),'')
 x.tools[0].inputSchema.required=['username']
 save()
 writeFileSync(join(cwd,'mcp-tools.json'),JSON.stringify(x))
 const head=commit()
 assert.equal(run('setup.mjs').status,2)
 const result=run('check.mjs',base,head)
 assert.equal(result.status,1)
 assert.match(result.stdout,/Breaking evidence/)
 assert.equal(run('check.mjs',base,base).status,0)
})
