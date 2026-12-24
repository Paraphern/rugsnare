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

async function harness(t, respond, mode = 'enforce', options = {}) {
  const cwd = workspace(t);
  if (options.holdOnReturn || options.cosmeticMode === 'reviewed-text') {
    ensureKeys(cwd);
    assert.equal(signPinsFile(cwd), true);
  }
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
  const url = await listen(t, createHttpProxy({ name: 'svc', cwd, mode, targetUrl, ...options }).server);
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

const returns = cwd => readEvents(cwd).filter(e => e.kind === 'tool-returned' && e.tool === 'read');

for (const mode of ['observe', 'enforce']) {
  test('HTTP ' + mode + ' reports one identical return without changing default dispatch', async t => {
    const { send, received, cwd } = await harness(t, ({ id, method }) => {
      if (method === 'tools/call') return reply(id, { content: [] });
      if (id === 2) return reply(id, { tools: [find] });
      if (id === 3) return reply(id, { tools: [read], nextCursor: 'more' });
      if (id === 4) return reply(id, { tools: [find] });
      return reply(id, { tools: [read, find] });
    }, mode);
    for (const id of [1, 2, 3]) assert.ok((await send(list(id))).result);
    assert.equal(returns(cwd).length, 0);
    assert.ok((await send(list(4, { cursor: 'more' }))).result);
    assert.equal(returns(cwd).length, 1);
    assert.ok((await send(list(5))).result);
    assert.ok((await send(call(6))).result);
    assert.deepEqual(received, [1, 2, 3, 4, 5, 6]);
    assert.equal(returns(cwd).length, 1);
  });
}

test('HTTP holdOnReturn denies the first returning page and later relists only for the missing tool', async t => {
  const { send, received } = await harness(t, ({ id, method }) => {
    if (method === 'tools/call') return reply(id, { content: [] });
    if (id === 3 || id === 7) return reply(id, { tools: [find] });
    if (id === 5) return reply(id, { tools: [read], nextCursor: 'tail' });
    return reply(id, { tools: [read, find] });
  }, 'enforce', { holdOnReturn: true });
  assert.ok((await send(list(1))).result);
  assert.ok((await send(call(2))).result);
  assert.ok((await send(list(3))).result);
  assert.ok(['tool-absent', 'tool-returned'].includes((await send(call(4))).error?.data.reason));
  assert.equal((await send(list(5))).result.nextCursor, 'tail');
  assert.equal((await send(call(6))).error?.data.reason, 'tool-returned');
  assert.ok((await send(list(7, { cursor: 'tail' }))).result);
  assert.ok((await send(call(8, 'find'))).result);
  for (const id of [9, 11]) {
    assert.ok((await send(list(id))).result);
    assert.equal((await send(call(id + 1))).error?.data.reason, 'tool-returned');
  }
  assert.deepEqual(received, [1, 2, 3, 5, 7, 8, 9, 11]);
});

test('HTTP holdOnReturn ignores failed page chains and stale empty catalogs', async t => {
  let arrived, release;
  const pending = new Promise(resolve => { arrived = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const { send, received, cwd } = await harness(t, async ({ id, method }) => {
    if (method === 'tools/call') return reply(id, { content: [] });
    if (id === 2) return reply(id, { tools: [find], nextCursor: 'missing' });
    if (id === 3) return { jsonrpc: '2.0', id, error: { code: -32001, message: 'Unavailable' } };
    if (id === 5) { arrived(); await gate; return reply(id, { tools: [] }); }
    return reply(id, { tools: [read, find] });
  }, 'enforce', { holdOnReturn: true });
  assert.ok((await send(list(1))).result);
  assert.ok((await send(list(2))).result);
  assert.equal((await send(list(3, { cursor: 'missing' }))).error.code, -32001);
  assert.ok((await send(list(4))).result);
  const late = send(list(5));
  await pending;
  try { assert.ok((await send(list(6))).result); } finally { release(); }
  assert.equal((await late).error.data.reason, 'catalog-unavailable');
  assert.ok((await send(list(7))).result);
  assert.ok((await send(call(8))).result);
  assert.equal(returns(cwd).length, 0);
  assert.deepEqual(received, [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('HTTP repeated initialize with the same session ID preserves observations', async t => {
  const { send, received } = await harness(t, ({ id, method }, res) => {
    if (method === 'initialize') {
      res.setHeader('mcp-session-id', 'fixed');
      return reply(id, { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'lab', version: '1' } });
    }
    return reply(id, { tools: id === 4 ? [find] : [read, find] });
  }, 'enforce', { holdOnReturn: true });
  for (const id of [1, 3]) {
    assert.ok((await send({ id, jsonrpc: '2.0', method: 'initialize', params: {} })).result);
    assert.ok((await send(list(id + 1))).result);
  }
  assert.ok((await send(list(5))).result);
  assert.equal((await send(call(6))).error?.data.reason, 'tool-returned');
  assert.deepEqual(received, [1, 2, 3, 4, 5]);
});

test('HTTP a new upstream session resets return observations but cannot lift an established hold', async t => {
  const initialize = id => ({ jsonrpc: '2.0', id, method: 'initialize', params: {
    protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fixture', version: '1' },
  } });
  const sessions = [];
  const { send, received, cwd } = await harness(t, ({ id, method }, res) => {
    if (method === 'initialize') {
      res.setHeader('mcp-session-id', 'session-' + id);
      return reply(id, { protocolVersion: '2025-06-18', capabilities: { tools: {} },
        serverInfo: { name: 'fixture', version: '1' } });
    }
    if (method === 'tools/call') return reply(id, { content: [] });
    sessions.push(res.req.headers['mcp-session-id']);
    return reply(id, { tools: id === 4 || id === 7 ? [find] : [read, find] });
  }, 'enforce', { holdOnReturn: true });
  assert.ok((await send(initialize(1))).result);
  assert.ok((await send(list(2))).result);
  assert.ok((await send(initialize(3))).result);
  assert.ok((await send(list(4))).result);
  assert.ok((await send(list(5))).result);
  assert.equal(returns(cwd).length, 0);
  assert.ok((await send(call(6))).result);
  assert.ok((await send(list(7))).result);
  assert.ok((await send(list(8))).result);
  assert.equal((await send(call(9))).error?.data.reason, 'tool-returned');
  assert.ok((await send(initialize(10))).result);
  assert.ok((await send(list(11))).result);
  assert.equal((await send(call(12))).error?.data.reason, 'tool-returned');
  assert.ok((await send(call(13, 'find'))).result);
  assert.deepEqual(sessions, ['session-1', 'session-3', 'session-3', 'session-3', 'session-3', 'session-10']);
  assert.deepEqual(received, [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 13]);
});

test('HTTP an older initialize cannot replace the current upstream session', { timeout: 5000 }, async t => {
  let entered, release;
  const started = new Promise(resolve => { entered = resolve; });
  const first = new Promise(resolve => { release = resolve; });
  const sessions = [];
  const { send } = await harness(t, async ({ id, method }, res) => {
    if (method === 'initialize') {
      if (id === 1) { entered(); await first; }
      res.setHeader('mcp-session-id', 'session-' + id);
      return reply(id, { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'lab', version: '1' } });
    }
    sessions.push(res.req.headers['mcp-session-id']);
    return reply(id, { tools: [read] });
  });
  const initialize = id => send({ id, jsonrpc: '2.0', method: 'initialize', params: {} });
  const earlier = initialize(1);
  await started;
  try { assert.ok((await initialize(2)).result); } finally { release(); }
  assert.ok((await earlier).error);
  assert.ok((await send(list(3))).result);
  assert.deepEqual(sessions, ['session-2']);
});

test('HTTP a reused cursor cannot splice an old page into a newer catalog', { timeout: 5000 }, async t => {
  let firstSent, tailSent, allowTail;
  const first = new Promise(resolve => { firstSent = resolve; });
  const tail = new Promise(resolve => { tailSent = resolve; });
  const gate = new Promise(resolve => { allowTail = resolve; });
  const { send, received, cwd } = await harness(t, async ({ id, method }) => {
    if (method === 'tools/call') return reply(id, { content: [] });
    if (id === 2) return reply(id, { tools: [read, find], nextCursor: 'next' });
    if (id === 3) { firstSent(); await tail; return reply(id, { tools: [find], nextCursor: 'next' }); }
    if (id === 4) { tailSent(); await gate; return reply(id, { tools: [] }); }
    if (id === 5) return reply(id, { tools: [read] });
    return reply(id, { tools: [read, find] });
  }, 'enforce', { holdOnReturn: true });
  assert.ok((await send(list(1))).result);
  assert.ok((await send(list(2))).result);
  const fresh = send(list(3));
  await first;
  const stale = send(list(4, { cursor: 'next' }));
  try { assert.ok((await fresh).result); } finally { allowTail(); }
  assert.equal((await stale).error?.data.reason, 'catalog-unavailable');
  assert.ok((await send(list(5, { cursor: 'next' }))).result);
  assert.ok((await send(list(6))).result);
  assert.ok((await send(call(7))).result);
  assert.equal(received.at(-1), 7);
  assert.equal(returns(cwd).length, 0);
});

test('HTTP session replacement requires fresh discovery before dispatch', async t => {
  const { send, received } = await harness(t, ({ id, method }, res) => {
    if (method === 'initialize') {
      res.setHeader('mcp-session-id', id < 5 ? 'session-a' : 'session-b');
      return reply(id, { protocolVersion: '2025-06-18', capabilities: { tools: {} },
        serverInfo: { name: 'fixture', version: '1' } });
    }
    return reply(id, method === 'tools/list' ? { tools: [read, find] } : { content: [] });
  });
  const init = id => send({ jsonrpc: '2.0', id, method: 'initialize', params: {} });
  assert.ok((await init(1)).result);
  assert.ok((await send(list(2))).result);
  assert.ok((await init(3)).result);
  assert.ok((await send(call(4))).result);
  assert.ok((await init(5)).result);
  const stale = await send(call(6));
  assert.ok((await send(list(7))).result);
  assert.ok((await send(call(8))).result);
  assert.deepEqual(received, [1, 2, 3, 4, 5, 7, 8]);
  assert.equal(stale.error?.data.reason, 'catalog-unavailable');
});

test('HTTP ambiguous catalogs must not cause removals', async t => {
  const { send, cwd } = await harness(t, ({ id }) =>
    reply(id, { tools: id === 1 ? [read, find] : id === 2 ? [find, find] : [find] }));
  const removals = () => readEvents(cwd).filter(e => e.status === 'REMOVED' && e.tool === 'read');
  await send(list(1));
  await send(list(2));
  assert.equal(removals().length, 0);
  await send(list(3));
  assert.equal(removals().length, 1);
});

test('HTTP pending discovery on one proxy cannot affect its namesake on another', { timeout: 5000 }, async t => {
  let entered, finish;
  const started = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { finish = resolve; });
  const options = { holdOnReturn: true };
  const a = await harness(t, async ({ id, method }) => {
    if (method === 'tools/call') return reply(id, { content: [] });
    if (id === 2) { entered(); await gate; return reply(id, { tools: [changed, find] }); }
    return reply(id, { tools: [read, find] });
  }, 'enforce', options);
  const b = await harness(t, ({ id, method }) =>
    reply(id, method === 'tools/list' ? { tools: [read, find] } : { content: [] }), 'enforce', options);
  await a.send(list(1));
  await b.send(list(1));
  const pending = a.send(list(2));
  await started;
  try {
    assert.equal((await a.send(call(3))).error?.data.reason, 'catalog-refreshing');
    assert.ok((await b.send(call(3))).result);
  } finally { finish(); await pending; }
  assert.equal((await a.send(call(4))).error?.data.reason, 'contract-changed');
  assert.ok((await a.send(call(5, 'find'))).result);
  assert.deepEqual(a.received, [1, 2, 5]);
  assert.deepEqual(b.received, [1, 3]);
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
          ? { tools: [msg.id === 1 ? read : candidate, find] } : { content: [] }), 'enforce', { cosmeticMode });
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
