import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { loadPins, ensureServer, savePins, pinTool } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../src/receipts.js';
import { readEvents } from '../src/events.js';
import { approveTarget } from '../src/targets.js';

const server = 'fixture';
const tool = 'mark_processed';
const action = {
  name: tool, description: 'Mark processed',
  inputSchema: { type: 'object', properties: { workspaceId: { type: 'string' } }, required: ['workspaceId'] },
};
const sample = { name: 'read_sample', description: 'Read sample', inputSchema: { type: 'object', properties: {} } };
const blue = { workspaceId: 'blue' };
const green = { workspaceId: 'green' };

function fixture(t, { signed = true } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-target-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  const pins = loadPins(cwd);
  const pin = ensureServer(pins, server, null);
  for (const def of [action, sample]) pinTool(pin, def, toolHash(def), { approved: true });
  savePins(pins, cwd);
  if (signed) {
    ensureKeys(cwd);
    assert.ok(signPinsFile(cwd));
  }
  const dir = path.join(cwd, '.rugsnare');
  const file = path.join(dir, 'contexts', 'active.json');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const switchTo = target => fs.writeFileSync(file, JSON.stringify({ version: 1, target }), { mode: 0o600 });
  switchTo('blue');
  const approve = (once = false) => approveTarget({ cwd, server, tool, argument: 'workspaceId',
    target: 'blue', context: 'active', once });
  const revoke = () => fs.writeFileSync(path.join(dir, 'revocations.json'),
    JSON.stringify({ version: 1, revoked: [{ server, tool }] }));
  return { cwd, file, switchTo, approve, revoke };
}

async function listen(t, service) {
  await new Promise((resolve, reject) => {
    service.once('error', reject);
    service.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    service.close(resolve);
    service.closeAllConnections?.();
  }));
  return 'http://127.0.0.1:' + service.address().port;
}

// Both transports exercise the real proxy and the same inert upstream.
// Count only calls that reached the fixture, independently of audit events.
async function connect(t, transport, cwd, options = {}) {
  const opts = { name: server, mode: 'enforce', cwd, config: {}, ...options };
  const calls = [], diagnostics = [];
  let catalog = [action, sample];
  let id = 0;
  function upstream(msg) {
    const result = msg.method === 'tools/list' ? { tools: catalog } : { content: [] };
    if (msg.method === 'tools/call') calls.push(msg.params);
    return { jsonrpc: '2.0', id: msg.id, result };
  }

  let exchange, refresh;
  if (transport === 'stdio') {
    const clientIn = new PassThrough();
    const child = { stdin: new PassThrough(), stdout: new PassThrough() };
    const pending = new Map();
    child.stdin.on('data', bytes => {
      const response = upstream(JSON.parse(bytes.toString()));
      queueMicrotask(() => child.stdout.write(JSON.stringify(response) + '\n'));
    });
    createProxy({ ...opts, streams: { clientIn, server: child },
      writeErr: text => diagnostics.push(text),
      writeOut: text => {
        const response = JSON.parse(text);
        if (response.method === 'notifications/tools/list_changed') return;
        pending.get(response.id)(response);
        pending.delete(response.id);
      },
    });
    exchange = msg => new Promise(resolve => {
      pending.set(msg.id, resolve);
      clientIn.write(JSON.stringify(msg) + '\n');
    });
    refresh = async current => {
      catalog = [action, current];
      child.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n');
      await new Promise(resolve => setImmediate(resolve));
    };
  } else {
    // The HTTP proxy writes user-facing diagnostics directly to stderr.
    t.mock.method(process.stderr, 'write', chunk => { diagnostics.push(String(chunk)); return true; });
    const targetUrl = await listen(t, http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(upstream(JSON.parse(body))));
    }));
    const endpoint = await listen(t, createHttpProxy({ ...opts, targetUrl }).server);
    exchange = async msg => {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(msg) });
      return res.json();
    };
  }
  async function rpc(method, params) {
    const msg = { jsonrpc: '2.0', id: ++id, method, params };
    const response = await exchange(msg);
    assert.equal(response.id, msg.id);
    diagnostics.push(response);
    return response;
  }
  const call = (args, name = tool) => rpc('tools/call', { name, arguments: args });
  const list = async (current = sample, selected = action) => {
    catalog = [selected, current];
    return (await rpc('tools/list', {})).result.tools;
  };
  function checkPrivacy() {
    assert.doesNotMatch(JSON.stringify([diagnostics, readEvents(cwd)]), /blue|green/);
  }
  return { call, list, calls, refresh, checkPrivacy };
}

function denied(response, reason) {
  assert.equal(response.error?.data?.reason, reason);
  assert.match(response.error.message, /RUGSNARE/);
  if (reason.startsWith('target-')) assert.match(response.error.message, /target|workspace|context/i);
  assert.ok(response.error.data.action);
}

for (const transport of ['stdio', 'http']) {
  test(transport + ' enforces both the fixed target and fresh context without changing arguments', async t => {
    const f = fixture(t);
    f.approve();
    const h = await connect(t, transport, f.cwd, { targetMode: 'enforce' });
    assert.deepEqual(await h.list(), [action, sample]);
    assert.ok((await h.call(blue)).result);
    f.switchTo('green');
    denied(await h.call(blue), 'target-changed');
    denied(await h.call(green), 'target-changed');
    f.switchTo('blue');
    denied(await h.call(green), 'target-changed');
    denied(await h.call({}), 'target-missing');
    denied(await h.call({ nested: blue }), 'target-missing');
    denied(await h.call({ workspaceId: 42 }), 'target-missing');
    denied(await h.call(undefined), 'target-missing');
    fs.unlinkSync(f.file);
    denied(await h.call(blue), 'target-unavailable');
    assert.ok((await h.call({}, sample.name)).result);
    f.switchTo('blue');
    assert.ok((await h.call(blue)).result);
    f.revoke();
    denied(await h.call(green), 'tool-revoked');
    denied(await h.call(blue), 'tool-revoked');
    assert.deepEqual(h.calls, [
      { name: tool, arguments: blue }, { name: sample.name, arguments: {} }, { name: tool, arguments: blue },
    ]);
    const events = readEvents(f.cwd);
    for (const reason of ['target-changed', 'target-missing', 'target-unavailable']) {
      assert.ok(events.some(e => e.kind === 'target-block' && e.reason === reason && e.transport === transport), reason);
    }
    assert.equal(events.filter(e => e.kind === 'revocation-block').length, 2);
    h.checkPrivacy();
  });

  test(transport + ' default target mode is off, observation records mismatches and forwards unchanged', async t => {
    const f = fixture(t);
    f.approve();
    const off = await connect(t, transport, f.cwd);
    assert.ok((await off.call(green)).result);
    assert.deepEqual(off.calls, [{ name: tool, arguments: green }]);
    assert.ok(!readEvents(f.cwd).some(e => e.reason === 'target-changed'));
    const observe = await connect(t, transport, f.cwd, { targetMode: 'observe' });
    assert.ok((await observe.call(green)).result);
    f.switchTo('green');
    assert.ok((await observe.call(blue)).result);
    assert.deepEqual(observe.calls, [{ name: tool, arguments: green }, { name: tool, arguments: blue }]);
    assert.equal(readEvents(f.cwd).filter(e => e.kind === 'target-warning' && e.reason === 'target-changed').length, 2);
    off.checkPrivacy();
    observe.checkPrivacy();
  });

  test(transport + ' one-time target grants allow only one matching dispatch', async t => {
    const f = fixture(t);
    f.approve(true);
    const h = await connect(t, transport, f.cwd, { targetMode: 'enforce' });
    denied(await h.call(green), 'target-changed');
    assert.ok((await h.call(blue)).result);
    denied(await h.call(blue), 'target-consumed');
    assert.deepEqual(h.calls, [{ name: tool, arguments: blue }]);
    assert.ok(readEvents(f.cwd).some(e => e.reason === 'target-consumed'));
    h.checkPrivacy();
  });

  test(transport + ' strict default quarantines even a final period', async t => {
    const f = fixture(t);
    const h = await connect(t, transport, f.cwd);
    const listed = await h.list({ ...sample, description: 'Read sample.' });
    assert.ok(!listed.some(x => x.name === sample.name));
    denied(await h.call({}, sample.name), 'contract-changed');
    assert.equal(h.calls.length, 0);
    const notice = readEvents(f.cwd).find(e => e.kind === 'description-review');
    assert.equal(notice.code, 'RS_DESCRIPTION_PERIOD');
    assert.match(notice.message, /rugsnare diff/);
  });

  test(transport + ' reviewed-text serves approved wording only for eligible spacing or period edits', async t => {
    const f = fixture(t);
    const h = await connect(t, transport, f.cwd, { cosmeticMode: 'reviewed-text' });
    for (const description of ['Read sample.', 'Read  sample']) {
      assert.deepEqual(await h.list({ ...sample, description }), [action, sample]);
      assert.ok((await h.call({}, sample.name)).result);
    }
    for (const changed of [
      { ...sample, description: 'Read account' },
      { ...sample, description: 'Read sample.', inputSchema: action.inputSchema },
    ]) {
      const listed = await h.list(changed);
      assert.ok(!listed.some(x => x.name === sample.name));
      denied(await h.call({}, sample.name), 'contract-changed');
    }
    assert.deepEqual(h.calls, [{ name: sample.name, arguments: {} }, { name: sample.name, arguments: {} }]);
    assert.equal(loadPins(f.cwd).servers[server].tools[sample.name].description, sample.description);
    const notices = readEvents(f.cwd).filter(e => e.kind === 'description-review');
    assert.deepEqual(notices.slice(0, 2).map(e => e.code), ['RS_DESCRIPTION_PERIOD', 'RS_DESCRIPTION_SPACING']);
    assert.ok(notices.slice(0, 2).every(e => /approved description/.test(e.message)));
  });

  test(transport + ' preserving reviewed text cannot override a target restriction', async t => {
    const f = fixture(t);
    f.approve();
    const h = await connect(t, transport, f.cwd, { targetMode: 'enforce', cosmeticMode: 'reviewed-text' });
    assert.deepEqual(await h.list(sample, { ...action, description: 'Mark  processed' }), [action, sample]);
    denied(await h.call(green), 'target-changed');
    assert.ok((await h.call(blue)).result);
    assert.deepEqual(h.calls, [{ name: tool, arguments: blue }]);
    h.checkPrivacy();
  });

  test(transport + ' target enforcement and reviewed-text require enforcement with signed pins', async t => {
    const signed = fixture(t), unsigned = fixture(t, { signed: false });
    for (const options of [{ targetMode: 'enforce' }, { cosmeticMode: 'reviewed-text' }]) {
      await assert.rejects(connect(t, transport, signed.cwd, { ...options, mode: 'observe' }), /enforce/i);
      await assert.rejects(connect(t, transport, unsigned.cwd, options), /sign/i);
      await assert.rejects(connect(t, transport, signed.cwd, { ...options, allowUnsignedPins: true }), /sign/i);
    }
  });
}

test('stdio private refresh applies reviewed wording before deciding which calls may pass', async t => {
  const f = fixture(t);
  const h = await connect(t, 'stdio', f.cwd, { cosmeticMode: 'reviewed-text' });
  assert.deepEqual(await h.list(), [action, sample]);
  await h.refresh({ ...sample, description: 'Read sample.' });
  assert.ok((await h.call({}, sample.name)).result);
  await h.refresh({ ...sample, description: 'Read account' });
  denied(await h.call({}, sample.name), 'contract-changed');
  assert.deepEqual(h.calls, [{ name: sample.name, arguments: {} }]);
});

test('one target reservation is shared by running stdio and HTTP proxies and survives restart', async t => {
  const f = fixture(t);
  f.approve(true);
  const options = { targetMode: 'enforce' };
  const stdio = await connect(t, 'stdio', f.cwd, options);
  const httpProxy = await connect(t, 'http', f.cwd, options);
  assert.ok((await httpProxy.call(blue)).result);
  denied(await stdio.call(blue), 'target-consumed');
  const restarted = await connect(t, 'stdio', f.cwd, options);
  denied(await restarted.call(blue), 'target-consumed');
  assert.deepEqual([...httpProxy.calls, ...stdio.calls, ...restarted.calls], [{ name: tool, arguments: blue }]);
});

for (const transport of ['stdio', 'http']) {
  test(transport + ' first sight of another tool cannot corrupt a signed store', async t => {
    const f = fixture(t);
    f.approve();
    const options = {targetMode:'enforce', cosmeticMode:'reviewed-text'};
    const h = await connect(t, transport, f.cwd, options);
    const listed = await h.list({...sample, name:'previously_unknown'});
    assert.ok(!listed.some(entry=>entry.name==='previously_unknown'));
    assert.equal(verifyPinsFile(f.cwd).status,'ok');
    assert.ok(!Object.hasOwn(loadPins(f.cwd).servers.fixture.tools,'previously_unknown'));
    const after = await connect(t, transport, f.cwd, options);
    await after.list();
    assert.ok((await after.call(blue)).result);
  });
}

test('HTTP refuses to send the local profile credential to the upstream', t => {
  const {cwd} = fixture(t);
  const accessToken = 'a'.repeat(64);
  fs.writeFileSync(path.join(cwd, '.rugsnare/access-profiles.json'), JSON.stringify({
    version: 1, profiles: { reader: [{ server, tools: [tool] }] }
  }));
  assert.throws(() => createHttpProxy({
    cwd, name: server, mode:'enforce', targetUrl:'http://127.0.0.1:1', accessProfile:'reader', accessToken,
    authConfig:{ headers:{ Authorization:'Bearer ' + accessToken } }
  }), /separate credential/);
});
