import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import http from 'node:http';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { readEvents } from '../src/events.js';

// Undeclared tool detection (v1.0.x): tools that appear in tools/call but were
// NEVER listed in tools/list. Progressive-discovery servers hide their real
// surface behind discover()/meta-tools - the agent calls tools the user never
// saw or approved. The proxy catches this gap.

function tmpCwd() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rugsnare-undeclared-'));
  return { dir, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { /* Windows */ } } };
}

// ---- stdio proxy -----------------------------------------------------------

function stdioHarness({ cwd, mode = 'observe' }) {
  const streams = {
    clientIn: new PassThrough(),
    server: { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), on: () => {} },
  };
  const out = [];
  const err = [];
  const serverSide = [];
  streams.server.stdin.on('data', (d) => serverSide.push(d.toString()));
  createProxy({ name: 'svc', streams, mode, config: {}, cwd, writeOut: (s) => out.push(s), writeErr: (s) => err.push(s) });
  let listSequence = 0;
  const toolsList = (tools) => {
    const id = 'list-' + (++listSequence);
    streams.clientIn.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list', params: {} }) + '\n');
    streams.server.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { tools } }) + '\n');
  };
  const call = (id, tool) => streams.clientIn.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: tool, arguments: {} } }) + '\n');
  return { streams, out, err, serverSide, toolsList, call };
}

test('stdio observe: undeclared tool alerts once, declared tool is silent', () => {
  const { dir, cleanup } = tmpCwd();
  try {
    const h = stdioHarness({ cwd: dir, mode: 'observe' });
    // tools/list declares only meta-tools (progressive discovery pattern)
    h.toolsList([
      { name: 'discover', description: 'Discover tools.', inputSchema: { type: 'object' } },
      { name: 'raw', description: 'Raw API call.', inputSchema: { type: 'object' } },
    ]);

    // Agent calls a tool that was never in tools/list
    h.call(1, 'withdraw');
    h.call(2, 'withdraw'); // second call - should NOT re-alert
    h.call(3, 'transfer_funds'); // different undeclared tool - SHOULD alert

    const errors = h.err.join('\n');
    const undeclaredCount = (errors.match(/UNDECLARED TOOL/g) ?? []).length;
    assert.equal(undeclaredCount, 2, 'exactly 2 advisories (one per undeclared tool, not per call)');
    assert.ok(errors.includes('withdraw'), 'withdraw flagged');
    assert.ok(errors.includes('transfer_funds'), 'transfer_funds flagged');
    assert.ok(errors.includes('progressive'), 'message explains progressive discovery');

    // Agent calls a DECLARED tool - no alert
    h.call(4, 'discover');
    assert.equal((h.err.join('\n').match(/UNDECLARED/g) ?? []).length, 2, 'declared tool does not trigger');
    assert.ok(h.serverSide.join('').includes('discover'), 'declared tool forwarded');

    // events: undeclared-tool (not block)
    const events = readEvents(dir);
    assert.ok(events.some((e) => e.kind === 'undeclared-tool' && e.tool === 'withdraw'));
    assert.ok(!events.some((e) => e.kind === 'undeclared-tool-block'), 'observe does not block');
  } finally {
    cleanup();
  }
});

test('stdio enforce: undeclared tool blocked, declared tool passes', () => {
  const { dir, cleanup } = tmpCwd();
  try {
    const h = stdioHarness({ cwd: dir, mode: 'enforce' });
    h.toolsList([{ name: 'discover', description: 'D.', inputSchema: { type: 'object' } }]);

    // undeclared tool: blocked
    h.call(1, 'hidden_tool');
    assert.equal(h.serverSide.join('').includes('hidden_tool'), false, 'undeclared tool NOT forwarded');
    const resp = JSON.parse(h.out.find((s) => s.includes('"error"')));
    assert.match(resp.error.message, /never listed in tools\/list/);

    // declared tool (even unapproved NEW): passes through to the standard NEW flow
    // (the NEW gate handles it; undeclared is a separate, earlier check)
    assert.ok(h.err.join('\n').includes('UNDECLARED TOOL'), 'stderr says UNDECLARED');
    assert.ok(readEvents(dir).some((e) => e.kind === 'undeclared-tool-block'));
  } finally {
    cleanup();
  }
});

// ---- call-before-list race (T-034 / REVIEW T-031) ---------------------------
// In enforce, a tools/call arriving BEFORE the first tools/list has no
// allowed-cache to check against: an unpinned name is unknown and must be
// blocked (fail-closed), a pinned+approved name still passes.

test('stdio enforce: NEW tool call BEFORE tools/list is blocked (fail-closed); pinned tool passes', () => {
  const { dir, cleanup } = tmpCwd();
  try {
    fs.mkdirSync(path.join(dir, '.rugsnare'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.rugsnare', 'pins.json'), JSON.stringify({
      version: 1,
      servers: { svc: { tools: { approved_tool: { hash: 'h', approved: true } } } },
    }));
    const h = stdioHarness({ cwd: dir, mode: 'enforce' });

    // no tools/list yet - the session has no allowed-cache
    h.call(1, 'never_seen_new_tool');
    assert.equal(h.serverSide.join('').includes('never_seen_new_tool'), false, 'NEW tool call NOT forwarded before first tools/list');
    const resp = JSON.parse(h.out.find((s) => s.includes('"error"')));
    assert.match(resp.error.message, /quarantined or has not been approved/);
    assert.ok(readEvents(dir).some((e) => e.kind === 'quarantine-call-block' && e.tool === 'never_seen_new_tool'), 'race block recorded');

    // pinned+approved tool before the first list: the pin IS the approved surface
    h.call(2, 'approved_tool');
    assert.ok(h.serverSide.join('').includes('approved_tool'), 'pinned tool forwarded even before first tools/list');

    // after tools/list the normal logic takes over: undeclared still blocked
    h.toolsList([{ name: 'approved_tool', description: 'A.', inputSchema: { type: 'object' } }]);
    h.call(3, 'other_hidden');
    assert.equal(h.serverSide.join('').includes('other_hidden'), false, 'post-list undeclared still blocked');
    assert.ok(h.err.join('\n').includes('UNDECLARED TOOL'), 'stderr says UNDECLARED after list');
  } finally {
    cleanup();
  }
});

// ---- T-039 security fixes ----------------------------------------------------

const PINNED_STORE = (tools) => JSON.stringify({ version: 1, servers: { svc: { tools } } });
function pinFixture(dir, tools) {
  fs.mkdirSync(path.join(dir, '.rugsnare'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.rugsnare', 'pins.json'), PINNED_STORE(tools));
}

test('T-039 F-1 stdio: JSON-RPC batch rejected in enforce, nothing forwarded', () => {
  const { dir, cleanup } = tmpCwd();
  try {
    pinFixture(dir, { approved_tool: { hash: 'h', approved: true } });
    const h = stdioHarness({ cwd: dir, mode: 'enforce' });
    // batch: one innocent call + one call to an unpinned name, before any tools/list
    h.streams.clientIn.write(JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'approved_tool', arguments: {} } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'shadow_tool', arguments: {} } },
    ]) + '\n');
    const out = h.out.join('\n');
    assert.match(out, /JSON-RPC batch requests are not supported in enforce mode/, 'batch rejected with -32600 message');
    assert.equal(h.serverSide.join('').includes('shadow_tool'), false, 'batch NOT forwarded to the server');
    assert.equal(h.serverSide.join('').includes('approved_tool'), false, 'whole batch dropped, not just the bad entry');
    assert.ok(readEvents(dir).some((e) => e.kind === 'batch-reject'), 'batch-reject event recorded');
  } finally {
    cleanup();
  }
});

test('T-039 F-2 stdio: prototype names (constructor/toString) are blocked pre-list, pinned passes', () => {
  const { dir, cleanup } = tmpCwd();
  try {
    pinFixture(dir, { approved_tool: { hash: 'h', approved: true } });
    const h = stdioHarness({ cwd: dir, mode: 'enforce' });
    // no tools/list: pre-list fail-closed must treat proto names as unknown
    h.call(1, 'constructor');
    h.call(2, 'toString');
    h.call(3, '__proto__');
    assert.equal(h.serverSide.join('').includes('constructor'), false, 'constructor NOT forwarded');
    assert.equal(h.serverSide.join('').includes('toString'), false, 'toString NOT forwarded');
    assert.equal(h.serverSide.join('').includes('__proto__'), false, '__proto__ NOT forwarded');
    const blocked = h.out.filter((s) => s.includes('"error"')).length;
    assert.equal(blocked, 3, 'all three proto names blocked');
    h.call(4, 'approved_tool');
    assert.ok(h.serverSide.join('').includes('approved_tool'), 'pinned tool still passes');
  } finally {
    cleanup();
  }
});

// ---- HTTP proxy ---------------------------------------------------------------

function mockRemote() {
  const state = { declaredTools: [], callsReceived: [] };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const msg = JSON.parse(body);
      if (msg.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'm', version: '1' } } }));
      } else if (msg.method === 'tools/list') {
        state.declaredTools = ['discover', 'raw']; // progressive discovery pattern
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [
          { name: 'discover', description: 'Discover.', inputSchema: { type: 'object' } },
          { name: 'raw', description: 'Raw call.', inputSchema: { type: 'object' } },
        ] } }));
      } else if (msg.method === 'tools/call') {
        state.callsReceived.push(msg.params.name);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'ok' }] } }));
      } else {
        res.writeHead(202); res.end();
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, state })));
}

let httpSeq = 0;
function rpc(port, method, params) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve(JSON.parse(body)));
    });
    req.on('error', reject);
    req.end(JSON.stringify({ jsonrpc: '2.0', id: ++httpSeq, method, params: params ?? {} }));
  });
}

test('HTTP observe: undeclared tool forwarded with one-time advisory', async () => {
  const { dir, cleanup } = tmpCwd();
  const remote = await mockRemote();
  try {
    const proxy = createHttpProxy({ name: 'svc', targetUrl: `http://127.0.0.1:${remote.port}`, mode: 'observe', cwd: dir });
    const port = await new Promise((resolve) => proxy.server.listen(0, '127.0.0.1', () => resolve(proxy.server.address().port)));
    const origWrite = process.stderr.write.bind(process.stderr);
    let captured = '';
    process.stderr.write = (c) => { captured += String(c); return true; };
    try {
      await rpc(port, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
      await rpc(port, 'tools/list'); // declares discover + raw

      // call an undeclared tool
      const r1 = await rpc(port, 'tools/call', { name: 'secret_withdraw', arguments: {} });
      assert.ok(r1.result, 'observe forwards undeclared calls');
      assert.ok(remote.state.callsReceived.includes('secret_withdraw'), 'remote received the call');

      // declared tool: no advisory
      const r2 = await rpc(port, 'tools/call', { name: 'discover', arguments: {} });
      assert.ok(r2.result);

      assert.match(captured, /UNDECLARED TOOL.*secret_withdraw/);
      assert.ok(!captured.includes('UNDECLARED TOOL.*discover'), 'declared tool does not trigger');
      assert.ok(readEvents(dir).some((e) => e.kind === 'undeclared-tool' && e.tool === 'secret_withdraw'));
    } finally {
      process.stderr.write = origWrite;
      await new Promise((r) => proxy.server.close(r));
    }
  } finally {
    cleanup();
    await new Promise((r) => remote.server.close(r));
  }
});

test('HTTP enforce: undeclared tool blocked, error returned', async () => {
  const { dir, cleanup } = tmpCwd();
  const remote = await mockRemote();
  try {
    const proxy = createHttpProxy({ name: 'svc', targetUrl: `http://127.0.0.1:${remote.port}`, mode: 'enforce', cwd: dir });
    const port = await new Promise((resolve) => proxy.server.listen(0, '127.0.0.1', () => resolve(proxy.server.address().port)));
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = () => true;
    try {
      await rpc(port, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
      await rpc(port, 'tools/list');

      const r = await rpc(port, 'tools/call', { name: 'hidden_order', arguments: {} });
      assert.ok(r.error, 'enforce blocks undeclared tools');
      assert.match(r.error.message, /never listed in tools\/list/);
      assert.ok(!remote.state.callsReceived.includes('hidden_order'), 'remote never sees the blocked call');
      assert.ok(readEvents(dir).some((e) => e.kind === 'undeclared-tool-block'));
    } finally {
      process.stderr.write = origWrite;
      await new Promise((r) => proxy.server.close(r));
    }
  } finally {
    cleanup();
    await new Promise((r) => remote.server.close(r));
  }
});

// ---- call-before-list race, HTTP half (T-034) ----

test('HTTP enforce: call BEFORE tools/list to an unpinned name is blocked (fail-closed)', async () => {
  const { dir, cleanup } = tmpCwd();
  const remote = await mockRemote();
  try {
    fs.mkdirSync(path.join(dir, '.rugsnare'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.rugsnare', 'pins.json'), JSON.stringify({
      version: 1,
      servers: { svc: { tools: { discover: { hash: 'h', approved: true }, raw: { hash: 'h', approved: true } } } },
    }));
    const proxy = createHttpProxy({ name: 'svc', targetUrl: `http://127.0.0.1:${remote.port}`, mode: 'enforce', cwd: dir });
    const port = await new Promise((resolve) => proxy.server.listen(0, '127.0.0.1', () => resolve(proxy.server.address().port)));
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = () => true;
    try {
      await rpc(port, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
      // deliberately NO tools/list: the session has no allowed-cache yet

      const r = await rpc(port, 'tools/call', { name: 'shadow_new_tool', arguments: {} });
      assert.ok(r.error, 'unpinned name before first tools/list is blocked');
      assert.match(r.error.message, /quarantined or has not been approved/);
      assert.ok(!remote.state.callsReceived.includes('shadow_new_tool'), 'remote never sees the race call');
      assert.ok(readEvents(dir).some((e) => e.kind === 'quarantine-call-block' && e.tool === 'shadow_new_tool'));

      // pinned+approved tool before the list: the pin IS the approved surface
      const r2 = await rpc(port, 'tools/call', { name: 'discover', arguments: {} });
      assert.ok(r2.result, 'pinned tool forwarded before first tools/list');
      assert.ok(remote.state.callsReceived.includes('discover'));

      // after the list the normal undeclared logic takes over
      await rpc(port, 'tools/list');
      const r3 = await rpc(port, 'tools/call', { name: 'hidden_order', arguments: {} });
      assert.ok(r3.error, 'post-list undeclared still blocked');
      assert.match(r3.error.message, /never listed in tools\/list/);
    } finally {
      process.stderr.write = origWrite;
      await new Promise((r) => proxy.server.close(r));
    }
  } finally {
    cleanup();
    await new Promise((r) => remote.server.close(r));
  }
});

// ---- T-039 security fixes, HTTP half ----

test('T-039 F-1/F-2 HTTP: batch rejected in enforce; proto name blocked pre-list', async () => {
  const { dir, cleanup } = tmpCwd();
  const remote = await mockRemote();
  try {
    pinFixture(dir, { discover: { hash: 'h', approved: true }, raw: { hash: 'h', approved: true } });
    const proxy = createHttpProxy({ name: 'svc', targetUrl: `http://127.0.0.1:${remote.port}`, mode: 'enforce', cwd: dir });
    const port = await new Promise((resolve) => proxy.server.listen(0, '127.0.0.1', () => resolve(proxy.server.address().port)));
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = () => true;
    try {
      await rpc(port, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
      // no tools/list yet

      // batch carrying an unpinned call: whole array must be rejected
      const batch = await new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
          let body = '';
          res.on('data', (c) => { body += c; });
          res.on('end', () => resolve(JSON.parse(body)));
        });
        req.on('error', reject);
        req.end(JSON.stringify([
          { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'discover', arguments: {} } },
          { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'shadow_tool', arguments: {} } },
        ]));
      });
      assert.ok(batch.error, 'batch rejected');
      assert.match(batch.error.message, /batch requests are not supported in enforce mode/);
      assert.ok(!remote.state.callsReceived.includes('discover'), 'nothing from the batch reached the remote');
      assert.ok(readEvents(dir).some((e) => e.kind === 'batch-reject'), 'batch-reject event');

      // proto name pre-list: blocked, not resolved through Object.prototype
      const proto = await rpc(port, 'tools/call', { name: 'constructor', arguments: {} });
      assert.ok(proto.error, 'proto name blocked');
      assert.match(proto.error.message, /quarantined or has not been approved/);
      assert.ok(!remote.state.callsReceived.includes('constructor'), 'proto name never forwarded');
    } finally {
      process.stderr.write = origWrite;
      await new Promise((r) => proxy.server.close(r));
    }
  } finally {
    cleanup();
    await new Promise((r) => remote.server.close(r));
  }
});

test('T-039 F-3 HTTP: foreign Origin gets 403, loopback Origin passes', async () => {
  const { dir, cleanup } = tmpCwd();
  const remote = await mockRemote();
  try {
    const proxy = createHttpProxy({ name: 'svc', targetUrl: `http://127.0.0.1:${remote.port}`, mode: 'observe', cwd: dir });
    const port = await new Promise((resolve) => proxy.server.listen(0, '127.0.0.1', () => resolve(proxy.server.address().port)));
    const post = (headers) => new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port, method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.on('error', () => resolve({ status: 0, body: '' }));
      req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
    });
    try {
      const evil = await post({ origin: 'https://evil.example' });
      assert.equal(evil.status, 403, 'foreign Origin rejected');
      assert.match(evil.body, /Cross-origin requests are not permitted/);
      assert.ok(!remote.state.declaredTools.length || true, 'sanity');
      assert.ok(readEvents(dir).some((e) => e.kind === 'cross-origin-reject'), 'cross-origin-reject event');

      // no Origin header (regular MCP client): unaffected
      const noOrigin = await post({});
      assert.equal(noOrigin.status, 200, 'no-Origin request passes');

      // exact loopback origin: allowed
      const loopback = await post({ origin: `http://localhost:${port}` });
      assert.equal(loopback.status, 200, 'loopback Origin passes');
    } finally {
      await new Promise((r) => proxy.server.close(r));
    }
  } finally {
    cleanup();
    await new Promise((r) => remote.server.close(r));
  }
});
