import { loadPins, ensureServer, pinTool, savePins } from './product/src/pins.js'
import { toolHash } from './product/src/hash.js'
import { ensureKeys, signPinsFile, verifyPinsFile } from './product/src/receipts.js'
import { readFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'

const cwd = process.cwd()
const [initial, updated] = JSON.parse(readFileSync(0, 'utf8'))
const pins = loadPins(cwd)
pinTool(ensureServer(pins, 'fixture', null), initial, toolHash(initial), {approved:true})
savePins(pins, cwd)
ensureKeys(cwd)
assert.equal(signPinsFile(cwd), true)
assert.equal(verifyPinsFile(cwd).status, 'ok')
console.log(JSON.stringify([toolHash(initial), toolHash(updated)]))
