import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { archiveReport } from '../src/upgrade-report.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const before = { source: 'one', scope: 'sandbox', profile: 'reader', protocol: 'v1', complete: true };
const after = { ...before };
const context = { before, after };
const tool = { name: 'lookup', description: 'PRIVATE_FIXTURE: "text"', inputSchema: { type: 'object' } };
const saved = { tools: [tool] };
const response = result => ({ jsonrpc: '2.0', id: 0, result });

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'rs-saved-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  return (a, b, ctx = context, status = 0, archive = false) => {
    const names = ['before.json', 'after.json', 'context.json'];
    [a, b, ctx].forEach((value, i) => writeFileSync(join(cwd, names[i]),
      typeof value === 'string' ? value : JSON.stringify(value)));
    const args = archive ? ['archive', names[0], 'indexed'] : ['files', ...names];
    const r = spawnSync(process.execPath, [cli, 'review', ...args], {
      cwd, env: { HOME: cwd, USERPROFILE: cwd, PATH: process.env.PATH }, encoding: 'utf8', timeout: 15000,
    });
    assert.equal(r.status, status, r.error?.message ?? r.stderr + r.stdout);
    assert.doesNotMatch(r.stderr + r.stdout, /PRIVATE_FIXTURE/);
    assert.deepEqual(readdirSync(cwd).sort(), names.sort());
    if (!r.stdout) {
      assert.equal(status, 2);
      assert.match(r.stderr, /rugsnare:/);
      return null;
    }
    const report = JSON.parse(r.stdout);
    assert.equal(report.authorization, 'not_evaluated');
    return report;
  };
}

test('two files compare with the indexed archive engine, without changing archive exit codes', t => {
  const run = fixture(t);
  const a = { ...saved, _meta: { 'app.1mcp/capability-pagination': { complete: true } } };
  const b = { tools: [{ ...tool, description: 'New text' }] };
  const pair = { mode: 'descriptors', before: { ...before, ...a }, after: { ...after, ...b } };
  const report = run(response(a), b, context, 1);
  assert.deepEqual(report, archiveReport(pair, { full: true, indexed: true }));
  assert.deepEqual(report.rows[0].fields, ['description']);
  assert.deepEqual(run(pair, {}, context, 0, true), report);
  assert.equal(run(saved, { ...response(saved), id: 'later' }).summary.observedChange, false);
  assert.equal(run({ tools: [] }, response({ tools: [] })).summary.total, 0);
  assert.equal(run(saved, { tools: [] }, context, 1).summary.removed, 1);
  const changed = { tools: [{ ...tool, inputSchema: { type: 'object', required: ['item'] } }] };
  assert.deepEqual(run(saved, changed, context, 1).rows[0].fields, ['inputSchema']);
});

test('missing descriptions remain absent, metadata needs its own completeness assertion', t => {
  const run = fixture(t);
  const minimal = { name: tool.name, inputSchema: tool.inputSchema };
  const a = { tools: [minimal] }, b = { tools: [{ ...minimal, description: '' }] };
  const r = run(a, b, context, 1);
  assert.deepEqual(r.rows[0].fields, ['description']);
  assert.equal(r.metadata, 'unknown');
  const ctx = { ...before, extrasComplete: true };
  assert.equal(run(a, a, { before: ctx, after: ctx }).metadata, 'same');
});

test('mismatched and ambiguous observations exit 2 with diagnostics and no guessed match', t => {
  const run = fixture(t);
  const mismatch = run(saved, saved, { before, after: { ...after, scope: 'live' } }, 2);
  assert.deepEqual(mismatch.boundaries, ['scope']);
  assert.equal(mismatch.summary, null);
  const conflict = run({ tools: [tool, { ...tool, description: 'Other' }] }, saved, context, 2);
  assert.equal(conflict.comparability, 'partial');
  assert.deepEqual(conflict.rows, []);
  assert.equal(conflict.definitionComparison.groups[0].matched, 1);
});

test('context must explicitly cover both observations and cannot replace evidence', t => {
  const run = fixture(t);
  for (const bad of [{ before }, { ...context, mode: 'hashes' }, ...[
    { source: undefined }, { profile: '' }, { complete: undefined }, { complete: false },
    { tools: [] }, { extrasComplete: 'true' }, { at: '2026-01-02T00:00:00Z' },
  ].map(patch => ({ before: { ...before, ...patch }, after }))]) {
    assert.equal(run(saved, saved, bad, 2), null);
  }
  assert.equal(run(saved, saved, {
    before: { ...before, at: '2026-01-02T00:00:00Z' },
    after: { ...after, at: '2026-01-01T00:00:00Z' },
  }, 2), null);
});

test('unsafe integers and overflowing numbers never yield a clean files comparison', t => {
  const run = fixture(t);
  const page = literal => '{"tools":[{"name":"lookup","inputSchema":{"default":' + literal + '}}]}';
  assert.equal(run(page('9007199254740992'), page('9007199254740993'), context, 2), null);
  for (const bad of ['-9007199254740992', '1e309', '-1e309']) {
    assert.equal(run(saved, page(bad), context, 2), null);
  }
  const safe = page('[9007199254740991,-9007199254740991,0.25]');
  assert.equal(run(safe, safe).summary.observedChange, false);
});

test('failed, malformed, ambiguous or incomplete responses never turn into empty catalogs', t => {
  const run = fixture(t);
  for (const bad of [
    {}, [], null, 'PRIVATE_FIXTURE', '{"tools":[{"name":"PRIVATE_FIXTURE","name":"x","inputSchema":{}}]}',
    { tools: [{ name: 'lookup' }] }, { ...saved, source: 'another' }, { ...saved, partial: true },
    { ...response(saved), id: null }, { result: saved }, { ...response(saved), ...saved },
    { ...response(saved), error: { message: 'PRIVATE_FIXTURE' } }, response({ tools: [], nextCursor: '' }),
    { tools: [], _meta: { 'app.1mcp/capability-pagination': { incomplete: true } } },
    response({ tools: [], _meta: { 'app.1mcp/capability-pagination': { complete: false } } }),
  ]) assert.equal(run(saved, bad, context, 2), null);
});
