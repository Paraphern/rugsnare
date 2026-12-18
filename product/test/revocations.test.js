import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { createRevocationGuard } from '../src/revocations.js';
import { loadPins, ensureServer, savePins, pinTool } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { readEvents } from '../src/events.js';
import { ensureKeys, signEvents, verifyReceipts } from '../src/receipts.js';

const tools = ['read', 'deploy'].map(name => ({ name, description: name, inputSchema: { type: 'object' } }));
const call = (name, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: { harmless: 'opaque-value' } } });

function setup(t, withPins = true) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-revoke-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const file = path.join(cwd, '.rugsnare', 'revocations.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const put = entries => {
    fs.writeFileSync(file + '.tmp', JSON.stringify({ version: 1, revoked: entries }));
    fs.renameSync(file + '.tmp', file);
  };
  if (withPins) {
    const pins = loadPins(cwd);
    for (const server of ['svc', 'other']) {
      const pin = ensureServer(pins, server, null);
      for (const tool of tools) pinTool(pin, tool, toolHash(tool), { approved: true });
    }
    savePins(pins, cwd);
  }
  return { cwd, file, put };
}

function stdio(cwd, mode, name = 'svc') {
  const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), on() {} } };
  const wire = [], replies = [];
  streams.server.stdin.on('data', chunk => wire.push(JSON.parse(chunk.toString())));
  createProxy({ name, mode, cwd, config: {}, streams, writeOut: line => replies.push(JSON.parse(line)), writeErr() {} });
  return { wire, replies, send: msg => streams.clientIn.write(JSON.stringify(msg) + '\n') };
}

async function remote(t, cwd, mode) {
  const wire = [];
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', c => data += c);
    req.on('end', () => {
      const msg = JSON.parse(data); wire.push(msg);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [] } }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const proxy = createHttpProxy({ name: 'svc', targetUrl: 'http://127.0.0.1:' + server.address().port, mode, cwd, config: {} });
  await new Promise(resolve => proxy.server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => proxy.server.close(resolve)));
  async function send(msg) {
    const res = await fetch('http://127.0.0.1:' + proxy.server.address().port, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(msg) });
    return res.json();
  }
  return { wire, send };
}

for (const mode of ['observe', 'enforce']) {
  test('stdio ' + mode + ': immediate deny-only revocation; sticky; server scope; batch', t => {
    const { cwd, file, put } = setup(t);
    const h = stdio(cwd, mode);
    const other = stdio(cwd, mode, 'other');
    h.send(call('deploy'));
    put([{ server: 'svc', tool: 'deploy' }]);
    h.send(call('deploy', 2));
    h.send(call('read', 3));
    other.send(call('deploy', 4));
    h.send([call('read', 5), call('deploy', 6)]);
    put([]);
    h.send(call('deploy', 7));
    fs.unlinkSync(file);
    h.send(call('read', 8));
    put([]);
    h.send(call('read', 9));
    assert.deepEqual(h.wire.map(m => m.id), [1, 3, 9]);
    assert.deepEqual(other.wire.map(m => m.id), [4]);
    assert.deepEqual(h.replies.map(m => m.id), [2, null, 7, 8]);
    assert.ok(h.replies.every(m => /revocation/.test(m.error.message)));
    const evidence = readEvents(cwd).filter(e => ['revocation-block', 'call-dispatched'].includes(e.kind));
    assert.equal(evidence.filter(e => e.kind === 'revocation-block').length, 4);
    assert.equal(evidence.filter(e => e.kind === 'call-dispatched').length, 4);
    assert.ok(!JSON.stringify(evidence).includes('opaque-value'));
    const keys = ensureKeys(cwd);
    const signed = signEvents(evidence, keys.privateKey);
    assert.equal(verifyReceipts(signed, keys.publicKey).ok, true);
    signed[0].event.status = 'executed';
    assert.equal(verifyReceipts(signed, keys.publicKey).ok, false);
  });

  test('HTTP ' + mode + ': revocation blocks real upstream POST, including batches', async t => {
    const { cwd, put, file } = setup(t);
    const h = await remote(t, cwd, mode);
    assert.ok((await h.send(call('deploy'))).result);
    put([{ server: 'svc', tool: 'deploy' }]);
    assert.match((await h.send(call('deploy', 2))).error.message, /revocation/);
    assert.ok((await h.send(call('read', 3))).result);
    assert.match((await h.send([call('read', 4), call('deploy', 5)])).error.message, /revocation/);
    put([]);
    assert.match((await h.send(call('deploy', 6))).error.message, /revocation/);
    fs.writeFileSync(file, '{');
    assert.match((await h.send(call('read', 7))).error.message, /revocation/);
    put([{ server: 'svc', tool: null }]);
    assert.match((await h.send(call('read', 8))).error.message, /revocation/);
    assert.deepEqual(h.wire.map(m => m.id), [1, 3]);
    const evidence = readEvents(cwd);
    assert.equal(evidence.filter(e => e.kind === 'call-dispatched').length, 2);
    assert.equal(evidence.filter(e => e.kind === 'revocation-block').length, 5);
  });
}

test('invalid, oversized or unknown documents fail closed; repaired document does not clear a prior denial', t => {
  const { cwd, file, put } = setup(t, false);
  const check = createRevocationGuard(cwd, 'svc');
  assert.equal(check(call('read')), null);
  put([{ server: 'svc', tool: 'read' }]);
  assert.equal(check(call('read')).reason, 'tool-revoked');
  for (const bad of [null, { version: 2, revoked: [] }, { version: 1, revoked: [{ server: 'svc' }] },
    { version: 1, revoked: [], allow: ['read'] }, { version: 1, revoked: [{ server: 'svc', tool: 'read', allow: true }] }]) {
    fs.writeFileSync(file, JSON.stringify(bad));
    assert.equal(check(call('deploy')).reason, 'revocation-state-unavailable');
  }
  fs.writeFileSync(file, ' '.repeat(1024 * 1024 + 1));
  assert.equal(check(call('deploy')).reason, 'revocation-state-unavailable');
  put([]);
  assert.equal(check(call('deploy')), null);
  assert.equal(check(call('read')).reason, 'tool-revoked');
  assert.equal(check({ method: 'tools/list' }), null);
});

test('startup observes existing revocations; only a new proxy session can clear them', t => {
  const { cwd, put } = setup(t);
  put([{ server: 'svc', tool: 'read' }]);
  const first = stdio(cwd, 'enforce');
  put([]);
  first.send(call('read'));
  assert.equal(first.wire.length, 0);
  assert.match(first.replies[0].error.message, /revocation/);
  const restarted = stdio(cwd, 'enforce');
  restarted.send(call('read'));
  assert.equal(restarted.wire.length, 1);
});
