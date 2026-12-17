import { readFileSync } from 'node:fs'
const prompt = new Map([['yes', true], ['no', false], ['unknown', null]])
if (!prompt.has(process.argv[2])) throw Error('Specify fresh approval requested: yes|no|unknown')
const rows = readFileSync(0,'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line))
if (rows.filter(r => r.mockDispatchCount === 0 && r.listRefetched === false).length !== 1 ||
    rows[0].mockDispatchCount !== 0 || rows[0].listRefetched !== false) {
  throw Error('Expected one complete server session starting with the notification')
}
console.log(JSON.stringify({ ...rows.at(-1), approvalRequested: prompt.get(process.argv[2]) }))
