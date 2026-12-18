import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { PassThrough } from 'node:stream';
import { prepareAccess } from '../src/access.js';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { loadPins, ensureServer, savePins, pinTool } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { readEvents } from '../src/events.js';
import { ensureKeys, signPinsFile, signEvents, verifyReceipts } from '../src/receipts.js';

const tools = ['read', 'deploy'].map(name => ({ name, description: name, inputSchema: { type: 'object' } }));
const call = (name, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: { harmless: 'opaque-value' }, _meta: { accessProfile: 'writer' } } });
const reply = (id, result = { content: [] }) => ({ jsonrpc: '2.0', id, result });

function setup(t, { expired = false, signed = true } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-access-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const pins = loadPins(cwd);
  const sp = ensureServer(pins, 'svc', null);
  for (const tool of tools) {
    const pin = pinTool(sp, tool, toolHash(tool), { approved: true });
    if (expired && tool.name === 'deploy') pin.pinnedAt = new Date(Date.now() - 600000).toISOString();
  }
  savePins(pins, cwd);
  fs.writeFileSync(path.join(cwd, '.rugsnare/access-profiles.json'), JSON.stringify({ version: 1, profiles: {
    reader: [{ server: 'svc', tools: ['read'] }], writer: [{ server: 'svc', tools: ['deploy'] }],
  } }));
  if (signed) { ensureKeys(cwd); signPinsFile(cwd); }
  return cwd;
}
function stdio(cwd, options = {}) {
  const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), on() {} } };
  const wire = [], replies = [];
  streams.server.stdin.on('data', chunk => wire.push(JSON.parse(chunk.toString())));
  createProxy({ name: 'svc', mode: 'enforce', cwd, config: {}, streams, writeOut: line => replies.push(JSON.parse(line)), writeErr() {}, ...options });
  return { wire, replies, send: msg => streams.clientIn.write(JSON.stringify(msg) + '\n'),
    receive: msg => streams.server.stdout.write(JSON.stringify(msg) + '\n') };
}
const cfg = (cwd, more = {}) => ({ cwd, server: 'svc', mode: 'enforce', transport: 'stdio', ...more });

test('signed approval age, malformed timestamps, and unsigned override', t => {
  const cwd = setup(t, { expired: true });
  const a = prepareAccess(cfg(cwd, { approvalMaxAge: 60 }));
  assert.equal(a.check(call('read')), null);
  assert.equal(a.check(call('deploy')).reason, 'approval-expired');
  assert.equal(a.check(call('unknown')).reason, 'no-signed-approval');
  assert.throws(() => prepareAccess(cfg(cwd, { approvalMaxAge: 0 })), /max age/);
  assert.throws(() => prepareAccess(cfg(cwd, { approvalMaxAge: 20, allowUnsignedPins: true })), /signed pins/);
  assert.throws(() => prepareAccess(cfg(cwd, { approvalMaxAge: 20, mode: 'observe' })), /enforce/);
  const unsigned = setup(t, { signed: false });
  assert.throws(() => prepareAccess(cfg(unsigned, { approvalMaxAge: 20 })), /signed pin store/);
  const pins = loadPins(cwd);
  pins.servers.svc.tools.read.pinnedAt = 'invalid';
  savePins(pins, cwd);
  assert.throws(() => prepareAccess(cfg(cwd, { approvalMaxAge: 20 })), /signed pin store/);
  signPinsFile(cwd);
  assert.equal(prepareAccess(cfg(cwd, { approvalMaxAge: 20 })).check(call('read')).reason, 'invalid-approval-time');
});

test('stdio: per-launch profiles cannot be changed by request metadata', t => {
  const cwd = setup(t);
  const reader = stdio(cwd, { accessProfile: 'reader' });
  const writer = stdio(cwd, { accessProfile: 'writer' });
  reader.send(call('deploy', 1));
  writer.send(call('read', 2));
  reader.send(call('read', 3));
  writer.send(call('deploy', 4));
  assert.deepEqual(reader.wire.map(m => m.id), [3]);
  assert.deepEqual(writer.wire.map(m => m.id), [4]);
  assert.match(reader.replies[0].error.message, /access restrictions/);
  assert.match(writer.replies[0].error.message, /access restrictions/);
  reader.receive(reply(3));
  writer.receive({ jsonrpc: '2.0', id: 4, error: { code: -32603, message: 'opaque-error' } });
  const evidence = readEvents(cwd).filter(e => e.kind === 'call-outcome');
  assert.deepEqual(evidence.map(e => [e.accessProfile, e.status]), [['reader','result-received'], ['writer','rpc-error']]);
  assert.notEqual(evidence[0].proxySessionId, evidence[1].proxySessionId);
  assert.ok(!JSON.stringify(evidence).includes('opaque-error'));
});

test('stdio: actual dispatch and reply are paired; stale reused ids become unknown', t => {
  const cwd = setup(t);
  const h = stdio(cwd);
  h.send(call('read', 1)); h.receive(reply(1, { isError: true }));
  h.send(call('deploy', 2)); h.receive(reply(999)); // unrelated reply
  h.receive({ jsonrpc: '2.0', id: 2, method: 'tools/list', result: {} }); // request, not reply
  h.send(call('read', 1)); // duplicate id, correlation disabled
  h.receive(reply(2)); h.receive(reply(1));
  const e = readEvents(cwd).filter(x => ['call-dispatched', 'call-outcome'].includes(x.kind));
  const dispatched = e.filter(x => x.kind === 'call-dispatched');
  const outcomes = e.filter(x => x.kind === 'call-outcome');
  assert.equal(dispatched.length, 3);
  assert.deepEqual(outcomes.map(x => x.status), ['tool-error','unknown-correlation','unknown-correlation']);
  assert.deepEqual(new Set(dispatched.map(x => x.callId)), new Set(outcomes.map(x => x.callId)));
  assert.ok(!JSON.stringify(e).includes('opaque-value'));
  const keys = ensureKeys(cwd); const receipts = signEvents(e, keys.privateKey);
  assert.equal(verifyReceipts(receipts, keys.publicKey).ok, true);
  receipts.at(-1).event.status = 'result-received';
  assert.equal(verifyReceipts(receipts, keys.publicKey).ok, false);
});

test('HTTP: local profile bearer and expiry are checked before upstream; credentials never forwarded', async t => {
  const cwd = setup(t, { expired: true });
  const token = crypto.randomBytes(32).toString('hex');
  const upstreamRequests = [];
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
      const msg = JSON.parse(b); upstreamRequests.push({ msg, authorization: req.headers.authorization });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(reply(msg.id, { isError: true, content: [] })));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const targetUrl = 'http://127.0.0.1:' + server.address().port;
  const options = { name:'svc', mode:'enforce', cwd, config:{}, targetUrl, accessProfile:'reader', approvalMaxAge:60 };
  assert.throws(() => createHttpProxy(options), /requires a distinct/);
  const p = createHttpProxy({ ...options, accessToken: token });
  await new Promise(resolve => p.server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => p.server.close(resolve)));
  const endpoint = 'http://127.0.0.1:' + p.server.address().port;
  async function send(msg, bearer) {
    const res = await fetch(endpoint, { method:'POST', headers:{ 'content-type':'application/json',
      ...(bearer ? { authorization:'Bearer '+bearer } : {}) }, body: JSON.stringify(msg) });
    return { status:res.status, body:await res.json() };
  }
  assert.equal((await send(call('read'), undefined)).status, 401);
  assert.equal((await send(call('read'), '0'.repeat(64))).status, 401);
  assert.match((await send(call('deploy', 2), token)).body.error.message, /access restrictions/);
  assert.equal((await send(call('read', 3), token)).body.result.isError, true);
  assert.deepEqual(upstreamRequests.map(x => x.msg.id), [3]);
  assert.equal(upstreamRequests[0].authorization, undefined);
  const events = readEvents(cwd);
  assert.equal(events.filter(x => x.kind === 'call-dispatched').length, 1);
  assert.equal(events.filter(x => x.kind === 'call-outcome')[0].status, 'tool-error');
  assert.ok(!JSON.stringify(events).includes(token));
  const ttl = createHttpProxy({name:'svc',mode:'enforce',cwd,config:{},targetUrl,approvalMaxAge:60});
  await new Promise(resolve => ttl.server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => ttl.server.close(resolve)));
  const expired = await fetch('http://127.0.0.1:'+ttl.server.address().port, {method:'POST', body:JSON.stringify(call('deploy',4))});
  assert.match((await expired.json()).error.message,/access restrictions/);
  assert.equal(upstreamRequests.length,1);
});

test('approval expiry advances during a session and clock rollback cannot revive it', t => {
  const cwd = setup(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const a = prepareAccess(cfg(cwd, { approvalMaxAge: 60 }));
  assert.equal(a.check(call('read')), null);
  now += 61000;
  assert.equal(a.check(call('read')).reason, 'approval-expired');
  now -= 61000;
  assert.equal(a.check(call('read')).reason, 'approval-expired');
});

test('signed timestamp parsing does not freeze the expiry decision or allow clock rollback', t => {
  const cwd = setup(t);
  const original = Date.now();
  let time = original;
  t.mock.method(Date, 'now', () => time);
  const access = prepareAccess(cfg(cwd, { approvalMaxAge: 60 }));
  assert.equal(access.check(call('read')), null);
  time += 61000;
  assert.equal(access.check(call('read')).reason, 'approval-expired');
  time = original;
  assert.equal(access.check(call('read')).reason, 'approval-expired');
});
