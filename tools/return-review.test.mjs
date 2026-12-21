import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { toolHash } from '../product/src/hash.js';
import { ensureServer, pinTool, savePins } from '../product/src/pins.js';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../product/src/receipts.js';
import { manageReturns, openReturnStore } from '../product/src/return-store.js';

const cli = fileURLToPath(new URL('./return-review.mjs', import.meta.url));
const pending = { tool: 'lookup', held: true, reviewable: false };
const fresh = (tool, age) => ({ tool, held: true, reviewable: true, observedAt: new Date(Date.now() - age).toISOString(),
  confirm: 'a'.repeat(64), contract: 'b'.repeat(64) });
const list = tools => ({ version: 1, server: 'catalog', scope: 'alpha', accessProfile: null, revision: 42, tools });
function run(data, expected = 0) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli], {
    input: typeof data === 'string' ? data : JSON.stringify(data), encoding: 'utf8', timeout: 10000,
  });
  assert.equal(status, expected);
  assert.doesNotMatch(stdout + stderr, /[a-f0-9]{64}|PRIVATE_INPUT|confirm|contract/);
  if (expected) {
    assert.equal(stdout, '');
    assert.match(stderr, /Cannot read this snapshot/);
  } else assert.equal(stderr, '');
  return stdout;
}

test('show one held tool among a thousand others with its scope and profile', () => {
  const tools = Array.from({ length: 1000 }, (_, i) => ({ ...pending, held: false, tool: 'other' + i }));
  const out = run({ ...list([...tools, pending]), accessProfile: 'viewer' });
  assert.match(out, /Server "catalog".*Scope "alpha".*Profile "viewer".*Revision 42/);
  assert.match(out, /1 held of 1001 tracked/);
  assert.match(out, /refresh the full catalog\n  "lookup"/);
  assert.doesNotMatch(out, /other|Reviewable/);
  assert.match(run(list([])), /0 held of 0 tracked/);
});

test('first expiring rows come first, stale and future observations need a refresh', () => {
  const out = run(list([fresh('later', 5000), fresh('expired', 310000), fresh('first', 180000), fresh('future', -60000)]));
  assert.match(out, /4 held of 4 tracked/);
  assert.match(out, /Reviewable[^\n]*\n  \d+s  "first"\n  \d+s  "later"/);
  assert.match(out, /refresh the full catalog\n  "expired"\n  "future"/);
});

test('malformed, inconsistent or duplicate rows cause no partial output', () => {
  const row = fresh('PRIVATE_INPUT', 12000);
  for (const invalid of ['', '{"confirm":"PRIVATE_INPUT"', list([row, row]), list([row, {}]),
    list([{ ...row, held: false }]), list([{ ...row, observedAt: 'bad' }]), list([{ ...row, confirm: '' }]),
    list([{ ...pending, contract: row.contract }]), { ...list([row]), revision: -1 }, { ...list([row]), version: 2 }]) {
    run(invalid, 2);
  }
});

test('names cannot insert terminal controls and digest-shaped names are hidden', () => {
  const out = run(list([fresh('lookup\n\x1b[0m\u202e', 1000), { ...pending, tool: 'a'.repeat(64) }]));
  assert.doesNotMatch(out, /\x1b|\u202e/);
  assert.ok(out.includes('lookup\\n\\u001b[0m\\u{202e}'));
  assert.ok(out.includes('[hidden]'));
});

test('a live CLI listing reports a fresh hold without changing the signed scope', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'rs-return-review-'));
  const key = 'RUGSNARE_RETURN_CHECKPOINT_DIR';
  const previous = process.env[key];
  process.env[key] = join(cwd, 'checkpoint');
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  const endpoint = { command: 'node', args: ['local-fixture.mjs'] };
  const pins = { version: 1, servers: {} };
  const sp = ensureServer(pins, 'lab', endpoint);
  for (const name of ['lookup', 'status']) {
    const tool = { name, description: 'Read one.', inputSchema: { type: 'object' } };
    pinTool(sp, tool, toolHash(tool));
  }
  savePins(pins, cwd);
  ensureKeys(cwd);
  assert.ok(signPinsFile(cwd));
  const options = { cwd, server: 'lab', scope: 'alpha', endpoint };
  manageReturns({ ...options, action: 'init' });
  const store = openReturnStore(options);
  const both = new Map([['lookup', true], ['status', true]]);
  store.observe(both);
  store.observe(new Map([['status', true]]));
  store.observe(both);
  const binary = fileURLToPath(new URL('../product/src/cli.js', import.meta.url));
  function listing() {
    const r = spawnSync(process.execPath, [binary, 'returns', 'list', '--server', 'lab', '--scope', 'alpha'],
      { cwd, encoding: 'utf8', timeout: 10000 });
    assert.equal(r.status, 0);
    return r.stdout;
  }
  const input = listing();
  const out = run(input);
  assert.match(out, /1 held of 2 tracked/);
  assert.match(out, /Reviewable[^\n]*\n  \d+s  "lookup"/);
  assert.doesNotMatch(out, /status/);
  assert.ok(input === listing(), 'scope changed during summary');
  assert.equal(verifyPinsFile(cwd).status, 'ok');
});
