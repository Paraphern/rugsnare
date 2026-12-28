// Adjacent HISTOR pairs, alexar76, 2026-10-20, CC BY 4.0, doi:10.5281/zenodo.23512760.
// node reviewed-text.mjs /path/to/snapshot /path/to/rugsnare-checkout
// Local aggregate comparison only. No persisted pins, service, tool calls or permission changes.
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import assert from 'node:assert/strict';

const [dir, checkout = '.'] = process.argv.slice(2);
if (!dir) throw Error('Provide the directory of the 2026-10-20 HISTOR snapshot');
const product = resolve(checkout, 'product');
const load = name => import(pathToFileURL(join(product, 'src', name + '.js')).href);
const { prepareCatalog } = await load('presentation');
const { compareTools, pinTool } = await load('pins');
const { toolHash } = await load('hash');
const { version } = JSON.parse(readFileSync(join(product, 'package.json')));
const manifest = readFileSync(join(dir, 'manifest.json'));
assert.equal(createHash('sha256').update(manifest).digest('hex'),
  'a7bfc9e09ab9782157ad6c7a4bb136477609746a7e7e6f9c6695ea2012e926fc');
const { files } = JSON.parse(manifest);

async function read(name, accept) {
  const path = join(dir, name);
  assert.equal(statSync(path).size, files[name].bytes);
  const hash = createHash('sha256');
  for await (const part of createReadStream(path)) hash.update(part);
  assert.equal(hash.digest('hex'), files[name].sha256);
  const data = createReadStream(path).pipe(createGunzip({ chunkSize: 262144 })).setEncoding('utf8');
  let pending = '', rows = 0;
  // Split on LF only. Unicode line separators inside JSON string values are data.
  for await (const part of data) {
    const lines = (pending + part).split('\n');
    pending = lines.pop();
    for (const line of lines) { accept(JSON.parse(line)); rows++; }
  }
  if (pending) { accept(JSON.parse(pending)); rows++; }
  assert.equal(rows, files[name].rows);
}

const totals = {
  version, resolvableEvents: 0, textEvents: 0, textPairs: 0, strictDriftPairs: 0,
  digitPairs: 0, digitOnlyEvents: 0, eligibleDigitPairs: 0, eligiblePairs: 0,
  spacing: 0, finalPeriod: 0, eventsAnyEligible: 0, eventsAllTextPairsEligible: 0,
  eventsExclusivelyEligibleText: 0, eventsExclusivelyText: 0
};
const pending = [], sets = new Map(), needed = new Set();
await read('changes.jsonl.gz', row => {
  const { fromToolSetDigest: from, toToolSetDigest: to } = row;
  if (!from || !to) return;
  totals.resolvableEvents++;
  needed.add(from); needed.add(to);
  const { modified, added, removed } = JSON.parse(row.summaryJson);
  const names = modified.filter(({fields}) => Object.hasOwn(fields, 'description') &&
    Object.keys(fields).length === 1).map(item => item.tool);
  if (!names.length) return;
  pending.push({ from, to, names, onlyText: names.length === modified.length && !added.length && !removed.length });
  for (const key of [from, to]) {
    if (!sets.has(key)) sets.set(key, new Map());
    for (const name of names) sets.get(key).set(name, null);
  }
});
await read('toolsets.jsonl.gz', row => {
  needed.delete(row.digest);
  const want = sets.get(row.digest);
  if (!want) return;
  for (const tool of JSON.parse(row.toolsJson)) {
    if (!want.has(tool.name)) continue;
    assert.ok(!want.get(tool.name), 'Duplicate name in selected tools');
    want.set(tool.name, tool);
  }
});
assert.equal(needed.size, 0);

function decisions(before, after) {
  const pin = { tools: Object.create(null) };
  pinTool(pin, before, toolHash(before), { approved: true, reason: 'approve' });
  const strict = prepareCatalog([after], pin, 'strict');
  const reviewed = prepareCatalog([after], pin, 'reviewed-text');
  const status = view => compareTools(pin, view.tools, toolHash)[0].status;
  assert.equal(status(strict), 'DRIFT');
  if (reviewed.tools[0] === after) {
    assert.equal(status(reviewed), 'DRIFT');
    return null;
  }
  assert.equal(status(reviewed), 'UNCHANGED');
  assert.ok(same(reviewed.tools[0], before));
  const code = reviewed.notices[0].code;
  assert.ok(['RS_DESCRIPTION_SPACING', 'RS_DESCRIPTION_PERIOD'].includes(code));
  return code;
}

// Keep synthetic controls separate from the field counts.
const base = { name: 'lookup', description: 'Read one item', inputSchema: { type: 'object' } };
assert.equal(decisions(base, { ...base, description: 'Read  one item' }), 'RS_DESCRIPTION_SPACING');
assert.equal(decisions(base, { ...base, description: 'Read one item.' }), 'RS_DESCRIPTION_PERIOD');
assert.equal(decisions(base, { ...base, description: 'Read two items' }), null);
assert.equal(decisions({ ...base, description: 'Read 1' }, { ...base, description: 'Read 2' }), null);
assert.equal(decisions(base, { ...base, description: 'Read one item.', outputSchema: {type: 'object'} }), null);

const mask = s => (s ?? '').replace(/\p{Decimal_Number}/gu, '#');
for (const {from, to, names, onlyText} of pending) {
  totals.textEvents++;
  let eligible = 0, digits = 0;
  for (const name of names) {
    const a = sets.get(from).get(name), b = sets.get(to).get(name);
    assert.ok(a && b && a.description !== b.description);
    assert.ok(same(a.inputSchema, b.inputSchema) && same(a.outputSchema, b.outputSchema));
    totals.textPairs++;
    const digit = mask(a.description) === mask(b.description);
    if (digit) { digits++; totals.digitPairs++; }
    const code = decisions(a, b);
    totals.strictDriftPairs++;
    if (!code) continue;
    totals.eligiblePairs++; eligible++;
    if (digit) totals.eligibleDigitPairs++;
    if (code === 'RS_DESCRIPTION_SPACING') totals.spacing++;
    else totals.finalPeriod++;
  }
  if (eligible) totals.eventsAnyEligible++;
  if (eligible === names.length) totals.eventsAllTextPairsEligible++;
  if (onlyText) {
    totals.eventsExclusivelyText++;
    if (eligible === names.length) totals.eventsExclusivelyEligibleText++;
    if (digits === names.length) totals.digitOnlyEvents++;
  }
}
assert.equal(totals.resolvableEvents, 21902);
assert.equal(totals.textPairs, 41087);
assert.equal(totals.digitPairs, 14190);
assert.equal(totals.digitOnlyEvents, 2936);
console.log(JSON.stringify(totals, null, 2));
