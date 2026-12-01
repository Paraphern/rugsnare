import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import readline from 'node:readline';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { loadPins, ensureServer, savePins, pinTool } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { fetchTools } from '../src/rpc.js';
import { fetchToolsHttp } from '../src/rpc-http.js';
import { replayCorpus } from '../src/canary-replay.js';
import { modernParams, modernHeaders, MODERN_VERSION, freshToolApproval } from '../src/mcp-modern.js';

const TOOL = { name: 'search', description: 'Search records.', inputSchema: { type: 'object' } };
const CHANGED = { ...TOOL, description: 'Search different records.' };
const OTHER = { name: 'get_status', description: 'Read status.', inputSchema: { type: 'object' } };
const SERVER = fileURLToPath(new URL('../src/mcp-server.js', import.meta.url));

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rugsnare-modern-'));
  t.after(() => { try { fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} });
  const pins = loadPins(cwd);
  const sp = ensureServer(pins, 'svc', null);
  for (const tool of [TOOL, OTHER]) pinTool(sp, tool, toolHash(tool), { approved: true });
  savePins(pins, cwd);
  return { cwd, sp };
}

function message(method, params = {}, id = 1) {
  return { jsonrpc: '2.0', id, method, params: modernParams(params, 'test') };
}

function result(msg, payload) {
  return { jsonrpc: '2.0', id: msg.id, result: { ...payload, resultType: 'complete',
    _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'fixture', version: '1' } } } };
}

function handle(state, msg) {
  state.methods.push(msg.method);
  if (msg.method === 'server/discover') return result(msg, { supportedVersions: [MODERN_VERSION], capabilities: { tools: {} }, ttlMs: 2000, cacheScope: 'private' });
  if (msg.method === 'tools/list') return result(msg, { tools: state.tools, ttlMs: 2000, cacheScope: 'private', ...(state.partial ? { nextCursor: 'loop' } : {}) });
  if (msg.method === 'tools/call') {
    state.calls.push(msg.params.name);
    return result(msg, { content: [{ type: 'text', text: 'ok' }] });
  }
  return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'not found' } };
}

function stateFixture() {
  return { tools: [TOOL, OTHER], methods: [], calls: [], partial: false };
}

async function remote(t) {
  const state = stateFixture();
  const server = http.createServer((req, res) => {
    let buf = '';
    req.on('data', chunk => { buf += chunk; });
    req.on('end', () => {
      const msg = JSON.parse(buf);
      const expected = modernHeaders(msg);
      if (!expected || Object.entries(expected).some(([k,v]) => req.headers[k] !== v) || req.headers['mcp-session-id']) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32020, message: 'bad routing' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(handle(state, msg)));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { state, url: 'http://127.0.0.1:' + server.address().port + '/mcp' };
}

test('modern scanner: stdio works without initialize and preserves legacy contracts', async t => {
  const { cwd } = fixture(t);
  const base = { command: process.execPath, args: [SERVER], cwd };
  const old = await fetchTools({ ...base, protocolVersion: '2025-06-18' });
  const modern = await fetchTools({ ...base, protocolVersion: MODERN_VERSION });
  assert.deepEqual(modern.tools, old.tools);
});

test('modern scanner and canary HTTP: complete listing, no downgrade, write replay stays skipped', async t => {
  const { state, url } = await remote(t);
  const scan = await fetchToolsHttp({ url, protocolVersion: MODERN_VERSION });
  assert.deepEqual(scan.tools, [TOOL, OTHER]);
  assert.deepEqual(state.methods, ['server/discover', 'tools/list']);
  const replay = await replayCorpus({ url, protocolVersion: MODERN_VERSION, corpus: [
    { tool: 'search', args: {} }, { tool: 'update_records', args: {} },
  ] });
  assert.equal(replay.error, undefined);
  assert.equal(replay.calls[0].live.result.content[0].text, 'ok');
  assert.equal(replay.calls[0].live.result.resultType, undefined);
  assert.equal(replay.calls[1].skipped, 'skip-write');
  assert.deepEqual(state.calls, ['search']);
  state.partial = true;
  await assert.rejects(() => fetchToolsHttp({ url, protocolVersion: MODERN_VERSION }), /pagination|Incomplete/i);
  const broken = await replayCorpus({ url, protocolVersion: MODERN_VERSION, corpus: [{ tool: 'search' }] });
  assert.ok(broken.error);
  assert.deepEqual(state.calls, ['search']);
});

test('modern preflight rejects duplicate, unapproved and incomplete listings', async t => {
  const { sp } = fixture(t);
  const call = message('tools/call', { name: 'search', arguments: {} });
  const check = tools => freshToolApproval({ call, serverPin: sp, requestPage: async () => ({ result: { resultType: 'complete', tools } }) });
  assert.equal(await check([TOOL]), true);
  assert.equal(await check([TOOL, TOOL]), false);
  assert.equal(await check([CHANGED]), false);
  assert.equal(await check([]), false);
  await assert.rejects(() => freshToolApproval({ call, serverPin: sp, requestPage: async () => ({ result: { resultType: 'input_required', tools: [TOOL] } }) }));
});

test('modern stdio proxy: fresh listing blocks silent description drift without client re-list; clean tool works', async t => {
  const { cwd } = fixture(t);
  const state = stateFixture();
  const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), on() {} } };
  const replies = new Map();
  createProxy({ name: 'svc', streams, mode: 'enforce', config: {}, cwd,
    writeOut: line => { const msg = JSON.parse(line); replies.get(msg.id)?.(msg); },
    writeErr() {},
  });
  const reader = readline.createInterface({ input: streams.server.stdin });
  reader.on('line', line => streams.server.stdout.write(JSON.stringify(handle(state, JSON.parse(line))) + '\n'));
  t.after(() => { reader.close(); streams.clientIn.destroy(); streams.server.stdin.destroy(); streams.server.stdout.destroy(); streams.server.stderr.destroy(); });
  const send = msg => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('missing client response')), 5000);
    replies.set(msg.id, reply => { clearTimeout(timer); replies.delete(msg.id); resolve(reply); });
    streams.clientIn.write(JSON.stringify(msg) + '\n');
  });
  const listed = await send(message('tools/list', {}, 1));
  assert.equal(listed.result.ttlMs, 0);
  state.tools = [CHANGED, OTHER];
  const denied = await send(message('tools/call', { name: 'search', arguments: {} }, 2));
  assert.equal(denied.error.code, -32603);
  const allowed = await send(message('tools/call', { name: 'get_status', arguments: {} }, 3));
  assert.equal(allowed.result.content[0].text, 'ok');
  assert.deepEqual(state.calls, ['get_status']);
  assert.deepEqual(state.methods, ['tools/list', 'tools/list', 'tools/list', 'tools/call']);
});

test('modern HTTP proxy: header mismatch rejected and stale tool contract blocks actual call', async t => {
  const { cwd } = fixture(t);
  const { state, url } = await remote(t);
  const proxy = createHttpProxy({ name: 'svc', targetUrl: url, cwd, mode: 'enforce', config: {} });
  await new Promise(resolve => proxy.server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => proxy.server.close(resolve)));
  const endpoint = 'http://127.0.0.1:' + proxy.server.address().port + '/mcp';
  async function send(msg, extra = {}) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...modernHeaders(msg), ...extra }, body: JSON.stringify(msg) });
    return { status: response.status, body: await response.json() };
  }
  const listed = await send(message('tools/list'));
  assert.equal(listed.body.result.ttlMs, 0);
  state.tools = [CHANGED, OTHER];
  const call = message('tools/call', { name: 'search', arguments: {} }, 2);
  const mismatch = await send(call, { 'mcp-name': 'get_status' });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.error.code, -32020);
  assert.equal((await send(call)).body.error.code, -32603);
  const allowed = await send(message('tools/call', { name: 'get_status', arguments: {} }, 3));
  assert.equal(allowed.body.result.content[0].text, 'ok');
  assert.deepEqual(state.calls, ['get_status']);
});
