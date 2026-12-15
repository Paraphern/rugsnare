import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {checkResults} from '../../product/src/impact.js'
const [direct, proxy] = JSON.parse(readFileSync(0,'utf8'))
for (const key of ['name','inputSchema','outputSchema']) assert.deepEqual(proxy.tool[key], direct.tool[key])
assert.deepEqual(proxy.result, direct.result)
assert.equal(proxy.result.isError,false)
const bad = structuredClone(proxy.result)
bad.structuredContent.item.count = "7"
const missing = structuredClone(proxy.result)
delete missing.structuredContent
const calls = [direct.result,proxy.result,bad,missing].map((result,i)=>({id:['direct','proxy','wrong-type','missing'][i],tool:'report',result}))
const rows = checkResults({tools:[proxy.tool]},calls)
console.log(rows)
assert.deepEqual(rows.map(x=>x.status),['accepted','accepted','rejected','rejected'])
