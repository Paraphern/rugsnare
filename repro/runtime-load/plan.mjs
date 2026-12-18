import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const sessions = 4
export const calls = 2500
export const warmup = 100
export const sampleMs = 100
export const plan = ['stdio', 'http'].flatMap(transport =>
  ['off', 'enforce', 'enforce', 'off'].map((targetMode, i) =>
    ({ transport, pair: 1 + Math.floor(i / 2), targetMode })))

export function identify(root) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json')))
  if (pkg.name !== 'rugsnare') throw Error('Expected the rugsnare package directory')
  const src = join(root, 'src')
  const hash = createHash('sha256')
  for (const name of readdirSync(src).filter(n => n.endsWith('.js') || n.endsWith('.mjs')).sort()) {
    hash.update(name).update('\0').update(readFileSync(join(src, name))).update('\0')
  }
  return { version: pkg.version, srcSha256: hash.digest('hex') }
}

export const round = value => Math.round(value * 1000) / 1000
