import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { toolHash } from '../src/hash.js';
import { loadPins, ensureServer, savePins, pinTool } from '../src/pins.js';
import { ensureKeys, signPinsFile } from '../src/receipts.js';
import { readEvents } from '../src/events.js';

const read = { name: 'read', description: 'Read one', execution: { taskSupport: 'optional' },
  inputSchema: { type: 'object' }, outputSchema: { type: 'object' }, annotations: { readOnlyHint: true } };
const other = { ...read, name: 'other' };
const handle = { taskId: 'private-handle', status: 'working', ttl: 60000 };
const report = { content: [{ type: 'text', text: 'private-result' }] };
const digest = text => createHash('sha256').update(text).digest('hex');
const original = 'Read only.\nЧтение ✓';
const stdioEndpoint = { command: 'node', args: ['local-fixture.js'] };

async function listen(t, server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

function workspace(t, endpoint, expected) {
  const cwd = fs.mkdtempSync(join(tmpdir(), 'rs-task-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  const pins = loadPins(cwd);
  const pin = ensureServer(pins, 'svc', endpoint);
  for (const tool of [read, other]) pinTool(pin, tool, toolHash(tool));
  if (expected !== undefined) pin.instructionsHash = expected;
  savePins(pins, cwd);
  ensureKeys(cwd);
  assert.equal(signPinsFile(cwd), true);
  return cwd;
}

// Both transports exercise the actual proxy and count requests received by
// the inert upstream, including private refreshes. Neither fixture executes a tool.
async function fixture(t, transport, { guardInstructions = true, guardTasks = true,
  expected = digest(original), ...options } = {}) {
  const wire = [], state = { instructions: original, tools: [read, other], handle, session: 'a' };
  function answer(msg) {
    wire.push(msg);
    let result;
    switch (msg.method) {
      case 'initialize': result = { serverInfo: { name: 'svc' }, instructions: state.instructions }; break;
      case 'tools/list': result = state.page?.(msg.params) ?? { tools: state.tools }; break;
      case 'tools/call': result = msg.params.task ? { task: state.handle } : { content: [] }; break;
      case 'tasks/result': result = state.report ?? report; break;
      default: result = {};
    }
    return { jsonrpc: '2.0', id: msg.id, result };
  }

  let targetUrl;
  if (transport === 'http') targetUrl = await listen(t, http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const msg = JSON.parse(raw);
    if (msg.method === 'initialize') res.setHeader('mcp-session-id', state.session);
    const response = answer(msg);
    if (msg.method === 'tools/list' && state.waitForPage) await state.waitForPage();
    res.end(JSON.stringify(response));
  }));
  const endpoint = targetUrl ? { url: targetUrl } : stdioEndpoint;
  const cwd = workspace(t, endpoint, expected);
  const args = { cwd, name: 'svc', mode: 'enforce', guardTasks, guardInstructions, ...options };
  let send;
  if (transport === 'http') {
    const url = await listen(t, createHttpProxy({ ...args, targetUrl }).server);
    send = async msg => (await fetch(url, { method: 'POST', body: JSON.stringify(msg) })).json();
  } else {
    const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough() } };
    const pending = new Map();
    const proxy = createProxy({ ...args, streams, endpoint, writeErr() {},
      writeOut(line) {
        const response = JSON.parse(line);
        assert.ok(pending.has(response.id), 'private and duplicate replies stay private');
        pending.get(response.id)(response);
        pending.delete(response.id);
      },
    });
    t.after(() => proxy.onExit(0));
    streams.server.stdin.on('data', data => {
      const msg = JSON.parse(data.toString());
      const response = answer(msg);
      queueMicrotask(async () => {
        if (msg.method === 'tools/list' && state.waitForPage) await state.waitForPage();
        streams.server.stdout.write(JSON.stringify(response) + '\n');
      });
    });
    send = msg => new Promise(resolve => {
      pending.set(msg.id, resolve);
      streams.clientIn.write(JSON.stringify(msg) + '\n');
    });
  }
  let id = 0;
  const rpc = (method, params = {}) => send({ jsonrpc: '2.0', id: ++id, method, params });
  const init = () => rpc('initialize');
  const list = () => rpc('tools/list');
  const submit = (name = 'read') => rpc('tools/call', { name, arguments: {}, task: {} });
  const get = (taskId = handle.taskId) => rpc('tasks/result', { taskId });
  const revoke = () => fs.writeFileSync(join(cwd, '.rugsnare', 'revocations.json'),
    JSON.stringify({ version: 1, revoked: [{ server: 'svc', tool: 'read' }] }));
  async function started() {
    assert.ok((await init()).result);
    assert.ok((await list()).result);
    assert.deepEqual((await submit()).result.task, handle);
  }
  return { state, cwd, rpc, wire, init, list, submit, get, revoke, started };
}

for (const transport of ['stdio', 'http']) {
  test(transport + ' verifies instructions before discovery, rejects replacements without echoing them', async t => {
    const f = await fixture(t, transport);
    assert.equal((await f.list()).error.data.reason, 'instructions-unverified');
    assert.equal(f.wire.length, 0);
    assert.equal((await f.init()).result.instructions, original);
    assert.ok((await f.list()).result);
    for (const text of ['private-change', null, { malformed: 'private-change' }, undefined, '\ud800']) {
      f.state.instructions = text;
      const response = await f.init();
      assert.equal(response.error.data.reason, 'instructions-unverified');
      assert.doesNotMatch(JSON.stringify(response), /private-change/);
      assert.equal((await f.rpc('tools/call', { name: 'read' })).error.data.reason, 'instructions-unverified');
    }
    assert.equal(f.wire.filter(m => m.method === 'tools/call').length, 0);
    assert.doesNotMatch(JSON.stringify(readEvents(f.cwd)), /private-change/);
  });
  test(transport + ' treats absence and an empty instruction as distinct', async t => {
    const f = await fixture(t, transport, { expected: null, guardTasks: false });
    f.state.instructions = undefined;
    assert.ok((await f.init()).result);
    f.state.instructions = '';
    assert.equal((await f.init()).error.data.reason, 'instructions-unverified');
  });
  test(transport + ' releases only after re-reading all pages, with no second invocation', async t => {
    const f = await fixture(t, transport);
    await f.started();
    f.state.page = ({ cursor }) => cursor ? { tools: [read] } :
      { tools: [{ ...other, description: 'Changed' }], nextCursor: 'page2' };
    assert.deepEqual((await f.get()).result, report);
    assert.deepEqual(f.wire.map(m => m.method), [
      'initialize', 'tools/list', 'tools/call', 'tasks/result', 'tools/list', 'tools/list',
    ]);
    assert.equal(f.wire.at(-1).params.cursor, 'page2');
    assert.doesNotMatch(JSON.stringify(readEvents(f.cwd)), /private-result|private-handle/);
  });
  test(transport + ' refuses an unknown task, a new session and duplicate task IDs', async t => {
    const f = await fixture(t, transport);
    await f.started();
    assert.equal((await f.get('unknown')).error.data.reason, 'task-unverified');
    assert.equal((await f.submit('other')).error.data.reason, 'task-id-conflict');
    assert.equal((await f.get()).error.data.reason, 'task-unverified');
    f.state.session = 'b';
    assert.ok((await f.init()).result);
    assert.ok((await f.list()).result);
    assert.equal((await f.get()).error.data.reason, 'task-unverified');
    assert.equal(f.wire.filter(m => m.method === 'tasks/result').length, 0);
  });
  test(transport + ' requires complete discovery and never revives a task after a confirmed gap', async t => {
    const f = await fixture(t, transport, { guardInstructions: false });
    assert.equal((await f.submit()).error.data.reason, 'task-unverified');
    await f.started();
    f.state.tools = [other];
    await f.list();
    f.state.tools = [read, other];
    await f.list();
    assert.equal((await f.get()).error.data.reason, 'task-unverified');
    assert.equal(f.wire.filter(m => m.method === 'tools/call').length, 1);
    assert.equal(f.wire.filter(m => m.method === 'tasks/result').length, 0);
  });
  test(transport + ' refuses incomplete, repeated and conflicting pages, then catches an execution-only edit', async t => {
    const f = await fixture(t, transport);
    await f.started();
    for (const bad of [{ tools: [read, read] }, { tools: [read], nextCursor: 'again' },
      { tools: [read], _meta: { 'app.1mcp/capability-pagination': { partial: true } } }]) {
      f.state.page = () => bad;
      const response = await f.get();
      assert.equal(response.error.data.reason, 'task-catalog-unverified');
      assert.doesNotMatch(JSON.stringify(response), /private-result/);
    }
    f.state.page = () => ({ tools: [{ ...read, execution: { taskSupport: 'required' } }] });
    const blocked = await f.get();
    assert.equal(blocked.error.data.reason, 'task-contract-changed');
    assert.doesNotMatch(JSON.stringify(blocked), /private-result/);
    f.state.page = undefined;
    assert.equal((await f.get()).error.data.reason, 'task-unverified');
  });
  test(transport + ' rechecks revocation during refresh and before subsequent fetches', async t => {
    const f = await fixture(t, transport);
    await f.started();
    f.state.page = () => { f.revoke(); return { tools: [read, other] }; };
    assert.equal((await f.get()).error.data.reason, 'task-unverified');
    assert.equal((await f.get()).error.data.reason, 'task-unverified');
    assert.equal(f.wire.filter(m => m.method === 'tasks/result').length, 1);
  });
  test(transport + ' invalidates an in-flight result when another initialize starts', async t => {
    const f = await fixture(t, transport);
    await f.started();
    let reached, resume;
    const waiting = new Promise(resolve => { reached = resolve; });
    const resumeRead = new Promise(resolve => { resume = resolve; });
    f.state.waitForPage = () => { reached(); return resumeRead; };
    const pending = f.get();
    await waiting;
    f.state.session = 'b';
    assert.ok((await f.init()).result);
    resume();
    const response = await pending;
    assert.equal(response.error.data.reason, 'task-unverified');
    assert.doesNotMatch(JSON.stringify(response), /private-result/);
    f.state.waitForPage = undefined;
    await f.list();
    assert.equal((await f.get()).error.data.reason, 'task-unverified');
  });
  test(transport + ' respects expiry and rejects a different related-task ID', async t => {
    const f = await fixture(t, transport);
    await f.started();
    f.state.report = { ...report, _meta: { 'io.modelcontextprotocol/related-task': { taskId: 'other' } } };
    assert.equal((await f.get()).error.data.reason, 'task-unverified');
    f.state.handle = { ...handle, taskId: 'short', ttl: 3 };
    assert.ok((await f.submit()).result);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal((await f.get('short')).error.data.reason, 'task-unverified');
    assert.equal(f.wire.filter(m => m.method === 'tasks/result').length, 1);
  });
  test(transport + ' catches output-only drift and keeps the effect local to that tool', async t => {
    const f = await fixture(t, transport);
    await f.started();
    f.state.handle = { ...handle, taskId: 'second' };
    assert.ok((await f.submit('other')).result);
    f.state.tools = [{ ...read, outputSchema: { type: 'string' } }, other];
    assert.equal((await f.get()).error.data.reason, 'task-contract-changed');
    assert.deepEqual((await f.get('second')).result, report);
    assert.equal(f.wire.filter(m => m.method === 'tools/call').length, 2);
  });
  test(transport + ' still applies catalog quarantine to a fresh private listing', async t => {
    const f = await fixture(t, transport, { quarantineScope: 'catalog' });
    await f.started();
    f.state.tools = [read];
    assert.equal((await f.get()).error.data.reason, 'task-contract-changed');
  });
  test(transport + ' preserves the existing behavior with both guards disabled', async t => {
    const f = await fixture(t, transport, { guardInstructions: false, guardTasks: false });
    f.state.instructions = 'Different';
    assert.equal((await f.init()).result.instructions, 'Different');
    assert.deepEqual((await f.get()).result, report);
    assert.equal(f.wire.length, 2);
  });
}

test('guards require enforce, a current verified pin, the original endpoint and a measured instructions field', t => {
  const init = (expected, opts = {}) => createHttpProxy({ cwd: workspace(t, { url: 'http://127.0.0.1' }, expected),
    mode: 'enforce', targetUrl: 'http://127.0.0.1', name: 'svc', guardInstructions: true, ...opts });
  for (const value of [undefined, 'abc', false, {}]) assert.throws(() => init(value), /instructions/i);
  assert.throws(() => init(null, { mode: 'observe' }), /enforce/i);
  assert.throws(() => init(null, { allowUnsignedPins: true }), /signed/i);
  assert.throws(() => init(null, { targetUrl: 'http://127.0.0.1/changed' }), /endpoint/i);
});

test('stdio closes an unverified delayed result exactly once when its private catalog never arrives', async t => {
  const cwd = workspace(t, stdioEndpoint, null);
  const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough() } };
  const wire = [], replies = [];
  streams.server.stdin.on('data', chunk => wire.push(JSON.parse(chunk.toString())));
  const proxy = createProxy({ cwd, name: 'svc', endpoint: stdioEndpoint, mode: 'enforce', guardTasks: true,
    streams, writeOut: line => replies.push(JSON.parse(line)), writeErr() {} });
  const put = (stream, msg) => stream.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
  put(streams.clientIn, { id: 1, method: 'tools/list' });
  put(streams.server.stdout, { id: 1, result: { tools: [read, other] } });
  put(streams.clientIn, { id: 2, method: 'tools/call', params: { name: 'read', task: {} } });
  put(streams.server.stdout, { id: 2, result: { task: handle } });
  put(streams.clientIn, { id: 3, method: 'tasks/result', params: { taskId: handle.taskId } });
  put(streams.server.stdout, { id: 3, result: report });
  assert.equal(wire.at(-1).method, 'tools/list');
  assert.equal(replies.length, 2);
  proxy.onExit(0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(replies.length, 3);
  assert.equal(replies[2].id, 3);
  assert.equal(replies[2].error.data.reason, 'upstream-unknown');
  assert.doesNotMatch(JSON.stringify(replies), /private-result/);
});
