import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import {once} from 'node:events'

const script = fileURLToPath(new URL('./bridge.mjs', import.meta.url))
const names = { '01':'get_booking', '02':'list_events', '05':'create_note', revoke:'read', control:'read' }
for (const route of ['direct','proxy']) {
  for (const [pair, target] of Object.entries(names)) {
    const access = target === 'read'
    if (access && route === 'direct') continue
    test(route + ' / ' + pair + ' keeps the client and proxy requests separate', {timeout: 10000}, async t => {
      const dir = mkdtempSync(join(tmpdir(), 'rs-matrix-'))
      const proc = spawn(process.execPath, [script,dir,route,pair,'standing-name'], {cwd:dir})
      const closed = once(proc,'close')
      t.after(async () => {
        if (proc.exitCode === null) proc.kill()
        await closed
        rmSync(dir,{recursive:true,force:true})
      })
      const lines = createInterface({input:proc.stdout})[Symbol.asyncIterator]()
      const receive = async () => JSON.parse((await lines.next()).value)
      let id = 0
      async function rpc(method, params = {}) {
        proc.stdin.write(JSON.stringify({jsonrpc:'2.0', id:++id, method, params})+'\n')
        const message = await receive()
        assert.equal(message.id, id)
        return message
      }
      const call = () => rpc('tools/call',{name:target,arguments:{}})
      const listed = async () => (await rpc('tools/list')).result.tools.some(x => x.name === target)
      const deny = route === 'proxy' && ['01','02','revoke'].includes(pair)
      assert.ok((await rpc('initialize')).result)
      assert.ok(await listed())
      assert.ok((await call()).result)
      if (!access) {
        assert.equal((await receive()).method, 'notifications/tools/list_changed')
        // The child's stdio loop processes the internal refresh first.
        assert.equal(await listed(), !deny)
      }
      assert.equal(Boolean((await call()).error), deny)
      proc.stdin.end()
      assert.equal((await closed)[0], 0)
      function field(file, key) {
        const path = join(dir,file)
        return existsSync(path) ? readFileSync(path,'utf8').trim().split('\n').map(s=>JSON.parse(s)[key]) : []
      }
      const trace = field('trace.jsonl','event')
      const count = event => trace.filter(x => x === event).length
      assert.equal(count('client-call'),2)
      assert.equal(count('client-list'),access ? 1 : 2)
      assert.equal(count('client-list-forwarded'),count('client-list'))
      assert.equal(count('proxy-list'),route === 'proxy' && !access ? 1 : 0)
      for (const kind of ['upstream-call','upstream-accepted','response-ok']) assert.equal(count(kind),deny ? 1 : 2)
      assert.equal(count('response-error'),Number(deny))
      if (access) assert.equal(field('dispatches.jsonl','count').length,count('upstream-accepted'))
      const events = field('.rugsnare/events.jsonl','kind')
      assert.equal(events.includes('quarantine-call-block'),deny && !access)
      assert.equal(events.includes('revocation-block'),deny && access)
      if (route === 'direct') assert.deepEqual(events,[])
    })
  }
}
