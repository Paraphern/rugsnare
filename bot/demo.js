import {readFileSync} from 'node:fs'
import {review} from './review.js'
const read = file => JSON.parse(readFileSync(file,'utf8'))
if (process.argv.length===4) {
  console.log(review(read(process.argv[2]),read(process.argv[3])))
} else {
  const base=read(new URL('./review.json',import.meta.url))
  const changed=structuredClone(base)
  const schema=changed.tools[0].inputSchema
  schema.properties={username:{type:'string'}}
  schema.required=['username']
  console.log(review(base,changed))
  console.log(review(base,base))
}
