import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {checkResults} from '../../product/src/impact.js'
const read = file => JSON.parse(readFileSync(file,'utf8'))
const cli = fileURLToPath(new URL('../../product/src/cli.js',import.meta.url))
for(const [file,code,missing] of [['before.json',1,6],['after.json',0,0]]) {
  const proc=spawnSync(process.execPath,[cli,'check-results','tools.json',file],{encoding:'utf8'})
  assert.equal(proc.status,code,proc.stderr)
  const {results}=JSON.parse(proc.stdout)
  assert.equal(results.length,7)
  assert.equal(results.filter(r=>r.reason==='missing-structured-content').length,missing)
  assert.equal(results.filter(r=>r.status==='accepted').length,7-missing)
  console.log(file,7-missing,'accepted,',missing,'missing, exit',code)
}
const wrong=read('after.json')
for(const {tool,result} of wrong) if(tool!=='box') result.structuredContent={value:result.structuredContent.result}
const control=checkResults(read('tools.json'),wrong)
assert.equal(control.filter(x=>x.reason==='schema-mismatch').length,6)
assert.equal(control.find(x=>x.tool==='box').status,'accepted')
console.log('Wrong envelope: 6 mismatches, unchanged object accepted')
