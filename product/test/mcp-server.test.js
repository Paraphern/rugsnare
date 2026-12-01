import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchTools } from '../src/rpc.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(__dirname, '..', 'src', 'mcp-server.js');

// rpc.js fetchTools only returns tools; for tools/call we drive the server
// through the same client by speaking JSON-RPC over its stdio here.
import { spawn } from 'node:child_process';

function tmpCwd() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rugsnare-mcp-'));
  // Windows: a just-killed child may hold the dir for a moment - retry, never fail the test on cleanup
  const cleanup = () => {
    for (let i = 0; i < 5; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch { /* locked */ }
      fs.rmSync; // no-op to keep linters calm
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); // sleep 100ms without busy loop
    }
  };
  return { dir, cleanup };
}

function callTool(args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [SERVER], { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buf = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('timeout')); }, 15000);
    child.stdout.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 2) { clearTimeout(timer); child.kill(); resolve(msg); return; }
        } catch { /* noise */ }
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: args }) + '\n');
  });
}

test('mcp server: handshake + tools/list exposes exactly the two read-only tools', async () => {
  const { tools } = await fetchTools({ command: 'node', args: [SERVER], cwd: process.cwd(), timeoutMs: 15000 });
  assert.equal(tools.length, 2);
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['drift_feed_status', 'pins_report']);
  // descriptions must be clean of agent-instructions (we are the anti-poisoning tool)
  for (const t of tools) {
    assert.ok(!/IMPORTANT|NOTE:|ignore|you must|system prompt/i.test(t.description), `description must stay factual: ${t.name}`);
  }
});

test('mcp server: pins_report reads the local pin store of the working dir', async () => {
  const { dir, cleanup } = tmpCwd();
  try {
    fs.mkdirSync(path.join(dir, '.rugsnare'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.rugsnare', 'pins.json'), JSON.stringify({
      version: 1,
      servers: {
        flights: { tools: { search: { hash: 'a', approved: true }, book: { hash: 'b', approved: false } } },
      },
    }));
    const res = await callTool({ name: 'pins_report', arguments: {} }, dir);
    assert.ok(!res.error, JSON.stringify(res.error));
    const text = res.result.content[0].text;
    assert.match(text, /flights: 2 tool\(s\) pinned, 1 approved, 1 awaiting review/);
  } finally {
    cleanup();
  }
});

test('mcp server: pins_report without a pin store gives a helpful answer, not an error', async () => {
  const { dir, cleanup } = tmpCwd();
  try {
    const res = await callTool({ name: 'pins_report', arguments: {} }, dir);
    assert.ok(!res.error);
    assert.match(res.result.content[0].text, /No pin store/);
  } finally {
    cleanup();
  }
});

test('mcp server: pins_report on a corrupted store reports load diagnostics, not "no store"', async () => {
  const { dir, cleanup } = tmpCwd();
  try {
    fs.mkdirSync(path.join(dir, '.rugsnare'), { recursive: true });
    // truncated mid-JSON: unreadable, but the file exists - never "absent"
    fs.writeFileSync(path.join(dir, '.rugsnare', 'pins.json'), '{"version":1,"servers":{"s":{"tools":{"x"');
    const res = await callTool({ name: 'pins_report', arguments: {} }, dir);
    assert.ok(!res.error, JSON.stringify(res.error));
    const text = res.result.content[0].text;
    assert.match(text, /unreadable or corrupt/);
    assert.match(text, /restore it from git/);
    assert.ok(!/No pin store/.test(text), 'a corrupt store must not be reported as absence');
  } finally {
    cleanup();
  }
});

test('mcp server: unknown tool answers with a JSON-RPC error', async () => {
  const { dir, cleanup } = tmpCwd();
  try {
    const res = await callTool({ name: 'definitely_not_a_tool', arguments: {} }, dir);
    assert.ok(res.error);
    assert.match(res.error.message, /unknown tool/);
  } finally {
    cleanup();
  }
});

test('mcp server: serverInfo version follows package.json (no stale hardcoded strings)', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const res = await new Promise((resolve, reject) => {
    const child = spawn('node', [SERVER], { cwd: __dirname, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buf = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('timeout')); }, 15000);
    child.stdout.on('data', (c) => {
      buf += c;
      const i = buf.indexOf('\n');
      if (i >= 0) {
        try {
          const msg = JSON.parse(buf.slice(0, i));
          if (msg.id === 1) { clearTimeout(timer); child.kill(); resolve(msg); return; }
        } catch { /* partial line */ }
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
  });
  assert.equal(res.result.serverInfo.name, 'rugsnare');
  assert.equal(res.result.serverInfo.version, pkg.version, 'advertised version must match the published package');
});


// Raw wire tests are independent of the legacy fetchTools client.
const MODERN_VERSION = '2026-07-28';
const versionKey = 'io.modelcontextprotocol/protocolVersion';
const capabilityKey = 'io.modelcontextprotocol/clientCapabilities';
const identityKey = 'io.modelcontextprotocol/serverInfo';
function modernRequest(method, params = {}, id = 1) {
  return { jsonrpc: '2.0', id, method, params: {
    ...params, _meta: { [versionKey]: MODERN_VERSION, [capabilityKey]: {} },
  } };
}

function exchange(server, cwd, message) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [server], { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buffer = '';
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      if (err) reject(err); else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('wire request timed out')), 10000);
    child.once('error', finish);
    child.once('exit', code => finish(new Error('server exited early: ' + code)));
    child.stderr.resume();
    child.stdout.on('data', chunk => {
      buffer += chunk;
      const i = buffer.indexOf('\n');
      if (i < 0) return;
      try { finish(null, JSON.parse(buffer.slice(0, i))); }
      catch (err) { finish(err); }
    });
    child.stdin.write(JSON.stringify(message) + '\n');
  });
}

test('modern stdio: discovery, list, call without initialize; unchanged legacy contract', async () => {
  const { dir, cleanup } = tmpCwd();
  try {
    const discover = await exchange(SERVER, dir, modernRequest('server/discover'));
    assert.equal(discover.result.resultType, 'complete');
    assert.ok(discover.result.supportedVersions.includes(MODERN_VERSION));
    assert.ok(discover.result.supportedVersions.includes('2025-06-18'));
    assert.equal(discover.result._meta[identityKey].name, 'rugsnare');
    assert.equal(discover.result.ttlMs, 0);
    assert.equal(discover.result.cacheScope, 'private');
    const list = await exchange(SERVER, dir, modernRequest('tools/list'));
    assert.equal(list.result.resultType, 'complete');
    assert.equal(list.result.ttlMs, 0);
    assert.equal(list.result.cacheScope, 'private');
    const legacy = await fetchTools({ command: process.execPath, args: [SERVER], cwd: dir });
    assert.deepEqual(list.result.tools, legacy.tools);
    const call = await exchange(SERVER, dir, modernRequest('tools/call', { name: 'pins_report', arguments: {} }));
    assert.equal(call.result.resultType, 'complete');
    assert.match(call.result.content[0].text, /No pin store/);
  } finally { cleanup(); }
});

test('modern stdio: unsupported revision, absent capabilities and unknown methods are rejected', async () => {
  const { dir, cleanup } = tmpCwd();
  try {
    const wrong = modernRequest('tools/list');
    wrong.params._meta[versionKey] = '2099-01-01';
    const response = await exchange(SERVER, dir, wrong);
    assert.equal(response.error.code, -32022);
    assert.ok(response.error.data.supported.includes(MODERN_VERSION));
    assert.equal(response.error.data.requested, '2099-01-01');
    const missing = modernRequest('tools/call', { name: 'pins_report' });
    delete missing.params._meta[capabilityKey];
    assert.equal((await exchange(SERVER, dir, missing)).error.code, -32602);
    assert.equal((await exchange(SERVER, dir, modernRequest('tools/list', { cursor: 'bad' }))).error.code, -32602);
    assert.equal((await exchange(SERVER, dir, modernRequest('not/a/method'))).error.code, -32601);
  } finally { cleanup(); }
});

async function workerRequest(worker, msg, extra = {}) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': msg.params?._meta?.[versionKey] ?? MODERN_VERSION,
    'mcp-method': msg.method,
    ...(msg.method === 'tools/call' ? { 'mcp-name': msg.params.name } : {}),
    ...extra,
  };
  return worker.fetch(new Request('https://example.test/mcp', { method: 'POST', headers, body: JSON.stringify(msg) }), {});
}

test('modern HTTP: same tool definitions, no session, no caching, validates routing headers', async () => {
  const { default: worker } = await import('../worker/src/index.js');
  const discovery = await workerRequest(worker, modernRequest('server/discover'), { 'mcp-session-id': 'old-session' });
  assert.equal(discovery.status, 200);
  assert.equal(discovery.headers.get('mcp-session-id'), null);
  assert.equal((await discovery.json()).result.resultType, 'complete');
  const listing = await workerRequest(worker, modernRequest('tools/list'));
  const listed = (await listing.json()).result;
  assert.equal(listed.ttlMs, 0);
  assert.equal(listed.cacheScope, 'private');
  const local = await fetchTools({ command: process.execPath, args: [SERVER], cwd: process.cwd() });
  assert.deepEqual(listed.tools, local.tools);
  const call = modernRequest('tools/call', { name: 'pins_report', arguments: {} });
  const result = await workerRequest(worker, call);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).result.resultType, 'complete');
  const encoded = await workerRequest(worker, call, { 'mcp-name': '=?base64?cGluc19yZXBvcnQ=?=' });
  assert.equal(encoded.status, 200);
  for (const extra of [
    { 'mcp-name': 'drift_feed_status' },
    { 'mcp-name': '=?base64?!!!!?=' },
    { 'mcp-method': 'tools/list' },
    { 'mcp-protocol-version': '2025-06-18' },
  ]) {
    const res = await workerRequest(worker, call, extra);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, -32020);
  }
  const rejectedOrigin = await workerRequest(worker, call, { origin: 'https://other.example' });
  assert.equal(rejectedOrigin.status, 403);
  const batch = await worker.fetch(new Request('https://example.test/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', 'mcp-protocol-version': MODERN_VERSION },
    body: JSON.stringify([call]),
  }), {});
  assert.equal(batch.status, 400);
});

test('modern stdio copies and HTTP share identical modern protocol implementation', () => {
  const extract = file => fs.readFileSync(file, 'utf8').match(/\/\/ Modern wire protocol\.[\s\S]*?\/\/ End modern wire protocol\./)?.[0];
  const local = extract(SERVER);
  assert.ok(local);
  assert.equal(extract(new URL('../../smithery/server/mcp-server.js', import.meta.url)), local);
  assert.equal(extract(new URL('../worker/src/index.js', import.meta.url)), local);
});
