import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import worker from './receipt-worker.mjs'
test('signed receipts label legacy and pilot reports independently',async()=>{
 const path='/v1/fixture/demo/1',url='https://example.invalid'+path
 let saved
 const env={REPORT_KEY:'fixture-only',REPORTS:{put:async(k,v)=>{saved=JSON.parse(v)}}}
 for(const reviewer of [undefined,'response-pilot']){
  const body=JSON.stringify({head:'a'.repeat(40),base:'b'.repeat(40),at:Date.now(),status:'unchanged',broken:0,examples:1,reviewer})
  const signature=createHmac('sha256',env.REPORT_KEY).update(path+'\n'+body).digest('hex')
  const send=sig=>worker.fetch(new Request(url,{method:'PUT',body,headers:{'content-length':String(body.length),'x-rugsnare-signature':sig}}),env)
  assert.equal((await send('0'.repeat(64))).status,401)
  assert.equal((await send(signature)).status,204)
  assert.equal(saved.reviewer,reviewer?'RugSnare response pilot':'RugSnare 1.7.2')
 }
})
