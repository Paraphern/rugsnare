import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
test('preview distinguishes incompatible, inconclusive, changed and unchanged',()=>{
 const dir=mkdtempSync(join(tmpdir(),'preview-'))
 const cli=fileURLToPath(new URL('./preview.mjs',import.meta.url))
 const run=(...paths)=>spawnSync(process.execPath,[cli,...paths],{encoding:'utf8'})
 try{
  const result=run()
  assert.match(result.stdout,/1 newly rejected/)
  assert.match(result.stdout,/1 affected/)
  assert.match(result.stdout,/saved response rejected/)
  assert.match(result.stdout,/0 newly rejected/)
  const a=join(dir,'a'),b=join(dir,'b')
  const s={tools:[{name:'read',inputSchema:{type:'object'}}],examples:[{id:'x',tool:'read',arguments:{}}]}
  writeFileSync(a,JSON.stringify(s))
  for(const [schema,exit] of [[{type:'object'},0],[{required:['key']},1],[{oneOf:[{}]},2],[{properties:{optional:{type:'integer'}}},3]]){
    writeFileSync(b,JSON.stringify({tools:[{name:'read',inputSchema:schema}]}))
    assert.equal(run(a,b).status,exit)
  }
  writeFileSync(b,'private-data')
  assert.equal(run(a,b).status,2)
  assert.doesNotMatch(run(a,b).stderr,/private-data/)
 }finally{rmSync(dir,{recursive:true})}
})
