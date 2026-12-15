import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {review} from './review.js'
const base=JSON.parse(readFileSync(new URL('./review.json',import.meta.url)))
for(const mode of ['same','rename','loop'])test('stdio snapshot '+mode,()=>{
  const r=spawnSync(process.execPath,['snapshot.js',process.execPath,'fixture.js',mode],{cwd:new URL('.',import.meta.url),encoding:'utf8',timeout:20000})
  if(mode==='loop'){assert.equal(r.status,1);assert.equal(r.stdout,'');return}
  assert.equal(r.status,0)
  assert.match(review(base,JSON.parse(r.stdout)),mode==='rename'?/1 breaking/:/No tracked changes/)
})
