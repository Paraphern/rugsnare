import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHttpProxy } from '../src/proxy-http.js';
import { loadPins, ensureServer, savePins, pinTool } from '../src/pins.js';
import { ensureKeys, signPinsFile } from '../src/receipts.js';
import { toolHash } from '../src/hash.js';
import { readEvents } from '../src/events.js';

const read = { name: 'read', description: 'Read an item', inputSchema: { type: 'object' } };
const find = { ...read, name: 'find' };
const changed = { ...read, description: 'Changed description' };
const list = (id, params = {}) => ({ jsonrpc: '2.0', id, method: 'tools/list', params });
const call = (id, name = 'read') => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} } });
const reply = (id, result) => ({ jsonrpc: '2.0', id, result });

function workspace(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-http-integrity-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  const pins = loadPins(cwd);
  const service = ensureServer(pins, 'svc', null);
  for (const tool of [read, find]) pinTool(service, tool, toolHash(tool));
  savePins(pins, cwd);
  return cwd;
}

async function listen(t, server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections?.();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

async function harness(t, respond, mode = 'enforce', cosmeticMode = 'strict') {
  const cwd = workspace(t);
  if (cosmeticMode === 'reviewed-text') { ensureKeys(cwd); signPinsFile(cwd); }
  fs.writeFileSync(path.join(cwd, '.rugsnare/policies.json'),
    JSON.stringify({ version: 1, rules: [], disabled: ['disabled'] }));
  const received = [];
  const targetUrl = await listen(t, http.createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    const msg = JSON.parse(data);
    received.push(msg.id);
    const response = await respond(msg, res);
    if (!res.writableEnded) res.end(JSON.stringify(response));
  }));
  const url = await listen(t, createHttpProxy({ name: 'svc', cwd, mode, cosmeticMode, targetUrl }).server);
  const send = async msg => {
    const res = await fetch(url, { method: 'POST', headers: { connection: 'close' }, body: JSON.stringify(msg) });
    return { status: res.status, ...await res.json() };
  };
  return { send, received, cwd };
}

test('HTTP profile checks literal and encoded local credentials in upstream URLs before startup', t => {
  const cwd = workspace(t);
  ensureKeys(cwd);
  signPinsFile(cwd);
  fs.writeFileSync(path.join(cwd, '.rugsnare/access-profiles.json'), JSON.stringify({ version: 1, profiles: { reader: [] } }));
  const accessToken = 'a'.repeat(64);
  const options = { name: 'svc', cwd, mode: 'enforce', accessToken, accessProfile: 'reader' };
  for (const targetUrl of ['https://example.invalid/?key=' + accessToken, 'https://user:' + '%61'.repeat(64) + '@example.invalid/']) {
    assert.throws(() => createHttpProxy({ ...options, targetUrl }), error =>
      /separate credential/.test(error.message) && !error.message.includes(accessToken) && !error.message.includes('example.invalid'));
  }
});

test('HTTP observe blocks the whole batch when a disabled tool is present', async t => {
  const { send, received, cwd } = await harness(t, msg => reply(msg.id, { content: [] }), 'observe');
  const blocked = await send([call(1), call(2, 'disabled')]);
  assert.equal(blocked.error.data.reason, 'tool-disabled');
  assert.equal(blocked.id, null);
  assert.ok((await send(call(3))).result);
  assert.deepEqual(received, [3]);
  assert.equal(readEvents(cwd).filter(e => e.kind === 'kill-switch-block' && e.tool === 'disabled').length, 1);
});

test('HTTP credentials with a known upstream stay bound to the reviewed URL', t => {
  const cwd = workspace(t);
  const targetUrl = 'https://example.invalid/tools';
  const proxy = url => createHttpProxy({ name: 'svc', cwd, targetUrl,
    authConfig: { url, headers: { Authorization: 'Bearer PRIVATE' } } });
  assert.throws(() => proxy('https://example.invalid/other'), error =>
    /credential mismatch/.test(error.message) && !/PRIVATE|example.invalid/.test(error.message));
  assert.throws(() => proxy(''), /credential mismatch/);
  assert.doesNotThrow(() => proxy('https://EXAMPLE.INVALID:443/tools'));
});

test('HTTP checks request shape before contacting the upstream', async t => {
  const { send, received } = await harness(t, msg => reply(msg.id, {}));
  for (const msg of [{ ...call(1), params: null }, { ...call(2), params: { name: ['read'] } }, list(undefined)]) {
    const failure = await send(msg);
    assert.equal(failure.status, 400);
    assert.equal(failure.error.data.reason, 'invalid-request');
  }
  assert.deepEqual(received, []);
});

test('HTTP invalid matching replies give recovery advice and unknown outcomes for JSON and SSE', async t => {
  const { send, received, cwd } = await harness(t, ({ id }, res) => {
    const invalid = { ...reply(id, { content: [] }), error: { code: 10, message: 'PRIVATE' } };
    if (id === 1) return invalid;
    if (id === 2) {
      res.setHeader('content-type', 'text/event-stream');
      res.end('data: ' + JSON.stringify(invalid) + '\n\n');
    }
    if (id === 3) {
      res.statusCode = 503;
      return reply(id, { content: [] });
    }
    if (id === 4) return { jsonrpc: '2.0', id, error: { code: -32001, message: 'Rejected' } };
  });
  for (const id of [1, 2, 3]) {
    const response = await send(call(id));
    assert.equal(response.status, 502);
    assert.equal(response.id, id);
    assert.equal(response.error.data.outcome, 'unknown');
    assert.match(response.error.data.action, /before retrying/);
    assert.doesNotMatch(JSON.stringify(response), /PRIVATE/);
  }
  assert.equal((await send(call(4))).error.code, -32001);
  assert.deepEqual(received, [1, 2, 3, 4]);
  assert.deepEqual(readEvents(cwd).filter(e => e.kind === 'call-outcome').map(e => e.status),
    [...Array(3).fill('unknown-no-valid-response'), 'rpc-error']);
});

test('HTTP only a tools/list result can update the catalog or release quarantine', async t => {
  const { send, received } = await harness(t, msg => reply(msg.id, msg.method === 'tools/list'
    ? { tools: [changed, find] } : { content: [], tools: [read] }));
  assert.equal((await send(list(1))).result.tools.some(t => t.name === 'read'), false);
  assert.deepEqual((await send(call(2, 'find'))).result.tools, [read]);
  assert.equal((await send(call(3))).error.data.reason, 'contract-changed');
  assert.deepEqual(received, [1, 2]);
});

test('HTTP catalog keeps earlier pages but removes names missing from the next full listing', async t => {
  const { send, received } = await harness(t, ({ id, method }) => {
    if (method !== 'tools/list') return reply(id, { content: [] });
    return reply(id, id === 1 ? { tools: [read], nextCursor: 'second' } : { tools: [find] });
  });
  await send(list(1));
  await send(list(2, { cursor: 'second' }));
  assert.ok((await send(call(3))).result);
  await send(list(4));
  assert.equal((await send(call(5))).error.data.reason, 'tool-absent');
  assert.ok((await send(call(6, 'find'))).result);
  assert.deepEqual(received, [1, 2, 3, 4, 6]);
});

test('HTTP approval on a later page cannot cancel drift on an earlier page', async t => {
  const { send, received } = await harness(t, ({ id }) =>
    reply(id, id === 1 ? { tools: [changed], nextCursor: 'second' } : { tools: [read] }));
  await send(list(1));
  const page = await send(list(2, { cursor: 'second' }));
  assert.equal(page.result.tools.some(t => t.name === 'read'), false);
  assert.equal((await send(call(3))).error.data.reason, 'contract-changed');
  assert.equal((await send(list(4))).result.tools[0].name, 'read');
  assert.deepEqual(received, [1, 2, 4]);
});

test('HTTP invalid catalogs block previous approvals until a valid fresh listing', async t => {
  const invalid = [{}, { tools: [null] }, { tools: [{ ...read, name: 7 }] },
    { tools: [{ ...read, inputSchema: [] }] }, { tools: [{ name: 'read' }] },
    { tools: [{ ...read, description: 7 }] }];
  const { send, received } = await harness(t, ({ id, method }) =>
    reply(id, method === 'tools/list' ? invalid[id - 1] ?? { tools: [read] } : { content: [] }));
  await send(list(0));
  for (let id = 1; id <= invalid.length; id++) {
    assert.equal((await send(list(id))).error.data.reason, 'catalog-unavailable');
    assert.equal((await send(call(10 + id))).error.data.reason, 'catalog-unavailable');
  }
  await send(list(30));
  assert.ok((await send(call(31))).result);
  assert.deepEqual(received, [0, 1, 2, 3, 4, 5, 6, 30, 31]);
});

test('HTTP late catalog responses cannot restore a tool after newer drift', async t => {
  let arrived, release;
  const pending = new Promise(resolve => { arrived = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const { send, received } = await harness(t, async ({ id }) => {
    if (id === 1) { arrived(); await gate; }
    return reply(id, { tools: [id === 1 ? read : changed] });
  });
  const first = send(list(1));
  await pending;
  try { await send(list(2)); } finally { release(); }
  assert.equal((await first).error.data.reason, 'catalog-unavailable');
  assert.equal((await send(call(3))).error.data.reason, 'contract-changed');
  assert.deepEqual(received, [1, 2]);
});

for (const cosmeticMode of ['strict', 'reviewed-text']) {
  for (const [label, candidate] of [
    ['unchanged', read],
    ['formatting', { ...read, description: 'Read  an item' }],
    ['scope change', { ...read, description: 'Read a complete item' }],
  ]) {
    for (let trial = 1; trial <= 10; trial++) {
      test(`HTTP inert catalog transition: ${cosmeticMode} / ${label} / ${trial}`, async t => {
        const { send, received, cwd } = await harness(t, msg => reply(msg.id, msg.method === 'tools/list'
          ? { tools: [msg.id === 1 ? read : candidate, find] } : { content: [] }), 'enforce', cosmeticMode);
        assert.ok((await send(list(1))).result);
        assert.ok((await send(call(2))).result);
        assert.ok((await send(list(3))).result);
        const response = await send(call(4));
        const allowed = label === 'unchanged' || (label === 'formatting' && cosmeticMode === 'reviewed-text');
        assert.equal(received.includes(4), allowed);
        if (!allowed) {
          assert.equal(response.error.data.reason, 'contract-changed');
          const alerts = readEvents(cwd).filter(e => e.kind === 'rugsnare.alert' && e.status === 'DRIFT');
          assert.equal(alerts.at(-1)?.descriptionReview?.kind, label === 'formatting' ? 'FORMAT_CANDIDATE' : 'REVIEW_REQUIRED');
        }
        else assert.ok(response.result);
      });
    }
  }
}
