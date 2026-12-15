import {readFileSync} from 'node:fs'
import {compareExamples} from 'rugsnare/src/impact.js'
import {schemaHash} from 'rugsnare/src/hash.js'
import assert from 'node:assert/strict'
const base=JSON.parse(readFileSync('golden.json')).result
assert.equal(base.tools.length,104)
const tool='ableton_set_song_key'
const select=x=>x.tools.find(t=>t.name===tool)
const upper=x=>select(x).inputSchema.properties.root_note
assert.equal(upper(base).maximum,11)
const cases=[0,10,11].map(n=>({id:'note-'+n,tool,arguments:{root_note:n,scale_name:'Major'}}))
for(const max of [11,12,10,11]){
  const head=structuredClone(base)
  upper(head).maximum=max
  const rows=compareExamples(base,head,cases)
  const broken=rows.filter(x=>x.status==='breaking')
  console.log('max',max,'changed schemas',head.tools.filter((t,i)=>schemaHash(t)!==schemaHash(base.tools[i])).length,'broken',broken.length,'of',rows.length,broken.map(x=>x.id))
  assert.equal(rows.length,3)
  assert.equal(rows.filter(x=>x.status==='unknown').length,0)
  assert.equal(broken.length,max===10?1:0)
  if(max===10)assert.equal(broken[0].id,'note-11')
}
