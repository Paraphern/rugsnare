import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { rpcError, policyError, quarantineDescription, requestId, upstreamError } from '../src/diagnostics.js';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { loadPins, ensureServer, savePins, pinTool } from '../src/pins.js';
import { toolHash } from '../src/hash.js';

const tool = { name: 'read', description: 'Read an item', inputSchema: { type: 'object' } };
const call = (name = 'read', args = {}) => ({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name, arguments: args } });
function context(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'rs-diagnostic-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const pins = loadPins(cwd);
  pinTool(ensureServer(pins, 'svc', null), tool, toolHash(tool), { approved: true });
  savePins(pins, cwd);
  return { name: 'svc', mode: 'enforce', config: {}, cwd };
}

function check(error, reason, outcome = 'blocked') {
  assert.equal(error.data.reason, reason);
  assert.equal(error.data.outcome, outcome);
  assert.ok(error.data.action.length > 10);
  assert.ok(error.message.includes(error.data.action));
  assert.doesNotMatch(error.message, /--mode observe|failMode|PRIVATE_VALUE|[\x00-\x1f]/);
}

test('reasons, recovery instructions, and uncertain outcomes stay distinct', () => {
  for (const reason of [
    'profile-denied', 'approval-expired', 'invalid-approval-time', 'no-signed-approval',
    'tool-revoked', 'server-revoked', 'revocation-state-unavailable', 'catalog-unavailable',
    'contract-changed', 'tool-disabled', 'tool-unapproved', 'tool-undeclared', 'tool-absent',
    'policy-approval-required', 'policy-denied', 'batch-rejected', 'proxy-fail-closed', 'budget-exceeded',
    'access-auth-required', 'cross-origin-rejected', 'request-too-large', 'invalid-request', 'invalid-json',
  ]) {
    const error = rpcError(reason);
    check(error, reason);
    if (reason !== 'proxy-fail-closed') assert.doesNotMatch(error.message, /could not complete its checks/);
  }
  check(upstreamError(new Error('forward timeout')), 'upstream-timeout', 'unknown');
  check(upstreamError(new Error('SSE: no matching response id')), 'upstream-mismatch', 'unknown');
  check(upstreamError(new Error('PRIVATE_VALUE')), 'upstream-unknown', 'unknown');
  check(policyError([], [{ rule: 'review', reason: 'PRIVATE_VALUE' }]), 'policy-approval-required');
  check(policyError([{ rule: 'deny\n\x1b[0m', reason: 'PRIVATE_VALUE' }], []), 'policy-denied');
  assert.equal(requestId({ id: { nested: 'PRIVATE_VALUE' } }), null);
  assert.equal(requestId({ id: 0 }), 0);
  assert.equal(requestId({ id: 'correlate' }), 'correlate');
  const alert = quarantineDescription([{ tool: 'read\x1b[0m', status: 'DRIFT' }, { tool, status: 'UNCHANGED' }]);
  assert.match(alert, /UNAPPROVED OR CONFLICT/);
  assert.doesNotMatch(alert, /[\x00-\x1f]/);
});

function stdio(t, opts = {}) {
  const config = context(t);
  const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough() } };
  const writes = [], errors = [], replies = [];
  streams.server.stdin.on('data', chunk => writes.push(JSON.parse(chunk.toString())));
  t.after(() => { streams.clientIn.destroy(); streams.server.stdin.destroy(); streams.server.stdout.destroy(); });
  createProxy({ ...config, streams, writeErr: line => errors.push(line), writeOut: line => replies.push(JSON.parse(line)), ...opts });
  return { writes, errors, replies, cwd: config.cwd,
    send(msg) { streams.clientIn.write(JSON.stringify(msg) + '\n'); },
    receive(msg) { streams.server.stdout.write(JSON.stringify(msg) + '\n'); },
  };
}

test('stdio identifies pending, failed, and changed catalogs even before a new client list', t => {
  const h = stdio(t);
  h.send(call('not-reviewed'));
  check(h.replies.pop().error, 'tool-unapproved');
  const refresh = () => h.receive({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
  refresh();
  h.send(call());
  check(h.replies.pop().error, 'catalog-refreshing');
  h.receive({ jsonrpc: '2.0', id: h.writes.at(-1).id, error: { code: -32000, message: 'PRIVATE_VALUE' } });
  h.send(call());
  check(h.replies.pop().error, 'catalog-unavailable');
  refresh();
  h.receive({ jsonrpc: '2.0', id: h.writes.at(-1).id, result: { tools: [{ ...tool, description: 'PRIVATE_VALUE' }] } });
  h.send(call());
  check(h.replies.pop().error, 'contract-changed');
  assert.ok(h.writes.every(m => m.method === 'tools/list'));
  assert.doesNotMatch(h.errors.join(''), /PRIVATE_VALUE/);
});

test('stdio denies a revoked tool even when the diagnostic sinks throw', t => {
  const fail = () => { throw new Error('test sink unavailable'); };
  const h = stdio(t, { writeErr: fail, writeOut: fail });
  writeFileSync(join(h.cwd, '.rugsnare/revocations.json'), JSON.stringify({ version: 1, revoked: [{ server: 'svc', tool: 'read' }] }));
  h.send(call());
  h.send(call('not-reviewed'));
  assert.deepEqual(h.writes, []);
});

test('stdio explains policy and revocation without echoing inputs', t => {
  const h = stdio(t);
  h.send(call('read', { session: { user: 'PRIVATE_VALUE' } }));
  check(h.replies.pop().error, 'policy-denied');
  const file = join(h.cwd, '.rugsnare/revocations.json');
  writeFileSync(file, '{');
  h.send(call());
  check(h.replies.pop().error, 'revocation-state-unavailable');
  writeFileSync(file, JSON.stringify({ version: 1, revoked: [{ server: 'svc', tool: null }] }));
  h.send(call());
  check(h.replies.pop().error, 'server-revoked');
  assert.deepEqual(h.writes, []);
  assert.doesNotMatch(h.errors.join(''), /PRIVATE_VALUE/);
});

test('HTTP distinguishes invalid requests, policy blocks, and an unresolved upstream response', async t => {
  const config = context(t);
  let dispatches = 0;
  async function listen(server) {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
  }
  const targetUrl = await listen(http.createServer((req, res) => {
    dispatches++;
    req.resume();
    req.on('end', () => res.end('PRIVATE_VALUE'));
  }));
  const url = await listen(createHttpProxy({ ...config, targetUrl }).server);
  const send = async body => {
    const r = await fetch(url, { method: 'POST', body, headers: { connection: 'close' } });
    return { status: r.status, ...await r.json() };
  };
  const malformed = await send('{"PRIVATE_VALUE":');
  assert.equal(malformed.status, 400);
  assert.equal(malformed.error.code, -32700);
  check(malformed.error, 'invalid-json');
  check((await send('null')).error, 'invalid-request');
  check((await send(JSON.stringify(call('other')))).error, 'tool-unapproved');
  check((await send(JSON.stringify(call('read', { session: { private: 'PRIVATE_VALUE' } })))).error, 'policy-denied');
  assert.equal(dispatches, 0);
  const unknown = await send(JSON.stringify(call()));
  assert.equal(unknown.id, 8);
  assert.equal(unknown.status, 502);
  check(unknown.error, 'upstream-unknown', 'unknown');
  assert.equal(dispatches, 1);
});

test('HTTP preserves split UTF-8 responses and accepts empty 202 only for notifications', async t => {
  const config = context(t);
  const start = async server => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    return 'http://127.0.0.1:' + server.address().port;
  };
  const targetUrl = await start(http.createServer(async (req, res) => {
    let wire = '';
    for await (const chunk of req) wire += chunk;
    const { id } = JSON.parse(wire);
    if (id !== 8) { res.writeHead(202); res.end(); return; }
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, result: { status: 'Принято' } }));
    const cut = body.indexOf('П') + 1;
    res.write(body.subarray(0, cut));
    setTimeout(() => res.end(body.subarray(cut)), 15);
  }));
  const url = await start(createHttpProxy({ ...config, targetUrl }).server);
  const send = msg => fetch(url, { method: 'POST', body: JSON.stringify(msg), headers: { connection: 'close' } });
  const reply = await send(call());
  assert.equal((await reply.json()).result.status, 'Принято');
  const notification = await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notification.status, 202);
  assert.equal(await notification.text(), '');
  const missing = await send({ ...call(), id: 9 });
  check((await missing.json()).error, 'upstream-unknown', 'unknown');
});
