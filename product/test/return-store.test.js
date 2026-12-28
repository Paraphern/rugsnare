import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { prepareAccess } from '../src/access.js';
import { approveTarget } from '../src/targets.js';
import { once } from 'node:events';
import { toolHash } from '../src/hash.js';
import { ensureServer, savePins, pinTool } from '../src/pins.js';
import { ensureKeys, signPinsFile, pinsSigPath } from '../src/receipts.js';
import { createReturnGuard } from '../src/tool-return.js';
import { manageReturns, openReturnStore } from '../src/return-store.js';

const item = {
  name: 'lookup', description: 'Read one.', inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
  outputSchema: { type: 'object' }, annotations: { readOnlyHint: true },
  _meta: { 'app.1mcp/route': { kind: 'tools', server: 'a', upstreamIdentity: 'original' } },
};
const other = { ...item, name: 'status' };
const both = new Map([[item.name, true], [other.name, true]]);
const only = name => new Map([[name, true]]);
const moduleUrl = new URL('../src/return-store.js', import.meta.url).href;

function fixture(t, init = true, cmd = { command: 'node', args: ['local-fixture.mjs'] }) {
  const temp = fs.mkdtempSync(join(tmpdir(), 'rs-return-'));
  const cwd = join(temp, 'project');
  const checkpoint = join(temp, 'anchor');
  const env = 'RUGSNARE_RETURN_CHECKPOINT_DIR';
  const previous = process.env[env];
  process.env[env] = checkpoint;
  t.after(() => {
    if (previous === undefined) delete process.env[env];
    else process.env[env] = previous;
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  });
  fs.mkdirSync(cwd);
  const pins = { version: 1, servers: {} };
  for (const name of ['lab', 'second']) {
    const sp = ensureServer(pins, name, cmd);
    for (const tool of [item, other]) pinTool(sp, tool, toolHash(tool));
  }
  savePins(pins, cwd);
  ensureKeys(cwd);
  assert.ok(signPinsFile(cwd));
  const options = { cwd, server: 'lab', scope: 'alpha', endpoint: cmd };
  const manage = (action, extra) => manageReturns({ ...options, action, ...extra });
  if (init) manage('init');
  const open = extra => openReturnStore({ ...options, ...extra });
  const state = join(cwd, '.rugsnare', 'returns');
  const file = dir => join(dir, fs.readdirSync(dir)[0]);
  const guard = extra => createReturnGuard({
    ...options, serverPin: pins.servers.lab, returnScope: options.scope,
    mode: 'enforce', holdOnReturn: true, approvedPinHash: n => pins.servers.lab.tools[n]?.hash,
    writeNotice() {}, transport: 'stdio', ...extra,
  });
  const row = () => manage('list').tools.find(entry => entry.tool === item.name);
  return { cwd, pins, options, open, manage, guard, row, state: () => file(state), head: () => file(checkpoint) };
}

function cycle(store) {
  store.observe(both);
  store.observe(only('status'));
  store.observe(both);
}

test('return state is opt-in, scoped, signed and cannot be silently recreated', t => {
  const f = fixture(t, false);
  assert.throws(f.open, /Return state/);
  assert.throws(() => f.manage('init', { scope: '../bad' }), /scope/);
  assert.deepEqual(f.manage('init').tools, []);
  assert.throws(() => f.manage('init'), /already exists/);
  assert.throws(() => f.guard({ mode: 'observe' }), /enforce/);
  assert.throws(() => f.guard({ holdOnReturn: false }), /hold-on-return/);
  assert.throws(() => f.guard({ serverPin: { tools: {} } }), /signed server/);
  fs.rmSync(pinsSigPath(f.cwd));
  assert.throws(f.open, /unsigned|signed/);
  assert.throws(() => f.manage('list'), /unsigned|signed/);
});

test('return store checks the signed endpoint before discovery', t => {
  const endpoint = { command: 'node', args: ['lab.mjs'] };
  const f = fixture(t, true, endpoint);
  assert.throws(() => f.open({ endpoint: { ...endpoint, args: ['other.mjs'] } }), /endpoint/);
  assert.doesNotThrow(() => f.open({ endpoint }));
  assert.throws(() => f.open({ endpoint: undefined }), /endpoint/);
  assert.throws(() => f.open({ serverPin: { ...f.pins.servers.lab, cmd: null } }), /endpoint/);
  assert.throws(() => createHttpProxy({
    cwd: f.cwd, name: 'lab', mode: 'enforce', returnScope: 'alpha', config: {}, targetUrl: 'http://127.0.0.1:1',
  }), /endpoint/);
});

test('missing endpoint metadata cannot initialize a durable scope', t => {
  const f = fixture(t, false, null);
  assert.throws(() => f.manage('init'), /signed endpoint/);
});

test('the first complete presence and a later gap can span independent processes', t => {
  const f = fixture(t);
  const child = code => {
    const script = `import { openReturnStore } from ${JSON.stringify(moduleUrl)};
      const store = openReturnStore(${JSON.stringify(f.options)});
      ${code}`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  child("store.observe(new Map([['lookup', true], ['status', true]]))");
  child("store.observe(new Map([['status', true]]))");
  assert.equal(f.row().reviewable, false);
  const observe = "store.observe(new Map([['lookup', true], ['status', true]]));";
  assert.equal(child(observe + "console.log(store.inspect('lookup'), store.inspect('status'))"), 'tool-returned undefined');
  const { confirm } = f.row();
  assert.match(confirm, /^[0-9a-f]{64}$/);
  f.manage('review', { tool: 'lookup', confirm });
  assert.equal(child(observe + "console.log(store.inspect('lookup'))"), 'undefined');
  assert.throws(() => f.manage('review', { tool: 'lookup', confirm }), /fresh/);
});

test('independent upstream, profile and discovery scope cannot release a namesake', t => {
  const f = fixture(t);
  cycle(f.open());
  const { confirm } = f.row();
  for (const key of [{ scope: 'beta' }, { server: 'second' }, { accessProfile: 'editors' }]) {
    assert.throws(() => f.open(key), /Return state/);
    f.manage('init', key);
    const independent = f.open(key);
    independent.observe(both);
    assert.equal(independent.inspect('lookup'), undefined);
    cycle(independent);
    assert.throws(() => f.manage('review', { ...key, tool: 'lookup', confirm }), /fresh/);
  }
  assert.equal(f.open().inspect('lookup'), 'tool-returned');
});

test('only an operator with a current review token can release the exact tool', t => {
  const f = fixture(t);
  const older = f.open();
  const writer = f.open();
  cycle(writer);
  const { confirm } = f.row();
  assert.throws(() => f.manage('review', { tool: 'status', confirm }), /fresh/);
  assert.throws(() => f.manage('review', { tool: 'lookup', confirm: '0'.repeat(64) }), /fresh/);
  f.manage('review', { tool: 'lookup', confirm });
  // An old process never inherits a newer operator decision.
  assert.equal(older.inspect('lookup'), 'tool-returned');
  assert.equal(writer.inspect('lookup'), 'tool-returned');
  assert.equal(older.inspect('status'), undefined);
  assert.equal(f.open().inspect('lookup'), undefined);
  cycle(f.open());
  fs.rmSync(join(f.cwd, '.rugsnare', 'keys', 'ed25519.pem'));
  assert.throws(() => f.manage('review', { tool: 'lookup', confirm: f.row().confirm }), /signing key/);
  assert.equal(f.row().held, true);
});

test('a stale observation, expired token or interrupted discovery cannot establish a review', t => {
  const f = fixture(t);
  const writer = f.open();
  writer.observe(both);
  const older = f.open();
  older.begin();
  writer.observe(only('status'));
  older.observe(both);
  assert.equal(f.row().reviewable, false);
  assert.equal(older.inspect('lookup'), 'tool-returned');
  older.begin();
  older.observe(both);
  const { confirm } = f.row();
  assert.ok(confirm);
  older.begin();
  assert.throws(() => f.manage('review', { tool: 'lookup', confirm }), /fresh/);
  older.observe(both);
  const token = f.row().confirm;
  assert.ok(token);
  const later = Date.now() + 301000;
  t.mock.method(Date, 'now', () => later);
  assert.equal(f.row().reviewable, false);
  assert.throws(() => f.manage('review', { tool: 'lookup', confirm: token }), /fresh/);
});

test('stale writers cannot silently rebind an old process after a new scan', t => {
  const f = fixture(t);
  const store = f.open();
  cycle(store);
  const { confirm } = f.row();
  const newTool = { ...item, outputSchema: { type: 'string' } };
  pinTool(f.pins.servers.lab, newTool, toolHash(newTool));
  savePins(f.pins, f.cwd);
  assert.ok(signPinsFile(f.cwd));
  assert.throws(() => store.observe(both), /state/);
  assert.throws(() => store.inspect('lookup'), /state/);
  assert.throws(() => f.manage('review', { tool: 'lookup', confirm }), /fresh/);
  assert.equal(f.row().reviewable, false);
  const current = f.open();
  current.observe(both);
  assert.equal(current.inspect('lookup'), 'tool-returned');
  assert.ok(f.row().reviewable);
});

test('simultaneous child writers preserve both denials and distrust stale positive evidence', { timeout: 15000 }, async t => {
  const f = fixture(t);
  f.open().observe(both);
  const children = ['lookup', 'status'].map(name => {
    const script = `import { openReturnStore } from ${JSON.stringify(moduleUrl)};
      const store = openReturnStore(${JSON.stringify(f.options)});
      store.begin();
      process.stdout.write("ready");
      process.stdin.once('data', () => { store.observe(new Map([['${name}', true]])); process.exit(0); });`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script]);
    t.after(() => { if (child.exitCode === null) child.kill(); });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4096); });
    const close = once(child, 'close');
    const ready = Promise.race([
      once(child.stdout, 'data'),
      close.then(([code, signal]) => { throw new Error('Writer stopped before ready ' +
        JSON.stringify({ name, code, signal, stderr })); }),
    ]);
    return { child, ready, close, details: () => stderr };
  });
  await Promise.all(children.map(({ ready }) => ready));
  for (const { child } of children) child.stdin.end('go');
  const results = await Promise.all(children.map(({ close }) => close));
  for (const [i, [code, signal]] of results.entries())
    assert.equal(code, 0, 'Writer failed ' + (signal ?? '') + ' ' + children[i].details());
  assert.deepEqual(f.manage('list').tools.map(row => [row.held, row.reviewable]), [[true, false], [true, false]]);
});

for (const part of ['state', 'head']) for (const fault of ['missing', 'damaged', 'old']) {
  test('refuse ' + fault + ' return ' + part + ' during a session and after restart', t => {
    const f = fixture(t);
    const writer = f.open();
    const file = f[part]();
    const older = fs.readFileSync(file);
    cycle(writer);
    if (fault === 'missing') fs.rmSync(file);
    else fs.writeFileSync(file, fault === 'old' ? older : '{');
    assert.throws(() => writer.inspect('lookup'), /state/);
    assert.throws(f.open, /state/);
    assert.throws(() => f.manage('init'), /already exists/);
  });
}

test('a live process rejects simultaneous rollback below its observed high-water mark', t => {
  const f = fixture(t);
  const files = [f.state(), f.head()];
  const old = files.map(file => fs.readFileSync(file));
  const live = f.open();
  cycle(live);
  files.forEach((file, i) => fs.writeFileSync(file, old[i]));
  assert.throws(() => live.inspect('lookup'), /state/);
});

test('an interrupted checkpoint replacement leaves the scope locked until operator recovery', t => {
  const f = fixture(t);
  const live = f.open();
  live.observe(both);
  const head = f.head();
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === head) throw new Error('injected interruption');
    rename(from, to);
  });
  assert.throws(() => live.observe(only('status')), /injected/);
  assert.ok(fs.statSync(head + '.lock').isDirectory());
  assert.throws(f.open, /lock/);
  fs.rmdirSync(head + '.lock');
  assert.throws(f.open, /state/);
});

for (const transport of ['stdio', 'http']) {
  test(transport + ' return guard independently verifies the current definition before review', t => {
    const f = fixture(t);
    const guard = f.guard({ transport });
    const list = (tools, cursor, next) => {
      if (!cursor) guard.begin();
      return guard.page(tools.map(tool => ({
        tool: transport === 'http' ? tool.name : tool, status: 'UNCHANGED',
      })), cursor, next, tools);
    };
    list([item, other]);
    list([other], undefined, 'tail');
    guard.failed();
    assert.equal(f.row().held, false);
    list([other]);
    assert.ok(guard.held('lookup'));
    for (const edit of [
      { description: 'Read everything.' }, { annotations: { readOnlyHint: false } },
      { outputSchema: { type: 'number' } }, { _meta: {} },
    ]) {
      list([{ ...item, ...edit }, other]);
      assert.equal(f.row().reviewable, false);
    }
    list([other], undefined, 'tail');
    list([item], 'tail');
    assert.equal(f.row().reviewable, true);
    assert.equal(guard.beforeDispatch({ method: 'tools/call', params: { name: 'lookup' } }).data.reason, 'tool-returned');
    assert.equal(guard.beforeDispatch({ method: 'tools/call', params: { name: 'status' } }), undefined);
  });
}

test('persistent scopes reject rewritten descriptor modes', t => {
  const { cwd } = fixture(t);
  const options = { cwd, server: 'lab', returnScope: 'alpha', mode: 'enforce', transport: 'stdio' };
  assert.throws(() => prepareAccess({ ...options, cosmeticMode: 'reviewed-text' }), /return|scope/i);
  assert.throws(() => prepareAccess({ ...options, argumentMode: 'verified-read' }), /return|scope/i);
});

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections?.();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

async function transportFixture(t, transport) {
  if (transport === 'stdio') return fixture(t);
  const handlers = new Map();
  const url = await listen(t, http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const message = JSON.parse(body);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(handlers.get(message.id)(message)));
  }));
  return { ...fixture(t, true, { url }), handlers, seq: 0 };
}

async function receiver(t, f, transport, options = {}) {
  const settings = { cwd: f.cwd, name: 'lab', mode: 'enforce', returnScope: 'alpha', config: {}, ...options };
  const received = [];
  let catalog, seq = 0, send;
  function upstream({ id, method, params }) {
    if (method === 'tools/call') received.push(params.name);
    return { jsonrpc: '2.0', id, result: method === 'tools/list' ? catalog : { content: [] } };
  }
  if (transport === 'stdio') {
    const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough() } };
    let respond;
    const proxy = createProxy({ ...settings, endpoint: f.options.endpoint, streams, writeErr() {}, writeOut(value) { respond(JSON.parse(value)); } });
    streams.server.stdin.on('data', line => {
      const result = upstream(JSON.parse(line.toString()));
      queueMicrotask(() => streams.server.stdout.write(JSON.stringify(result) + '\n'));
    });
    send = request => new Promise(resolve => {
      respond = resolve;
      streams.clientIn.write(JSON.stringify(request) + '\n');
    });
    t.after(() => proxy.onExit(0));
  } else {
    const address = await listen(t, createHttpProxy({ ...settings, targetUrl: f.options.endpoint.url }).server);
    send = async request => {
      f.handlers.set(request.id, upstream);
      try {
        return await (await fetch(address, { method: 'POST', headers: { connection: 'close' },
          body: JSON.stringify(request) })).json();
      } finally { f.handlers.delete(request.id); }
    };
  }
  const rpc = (method, params) => send({ jsonrpc: '2.0', id: f.handlers ? ++f.seq : ++seq, method, params });
  return {
    received,
    list(tools, cursor, nextCursor) {
      catalog = { tools, nextCursor };
      return rpc('tools/list', { cursor });
    },
    call: (name = 'lookup', args = {}) => rpc('tools/call', { name, arguments: args }),
  };
}

for (const transport of ['stdio', 'http']) {
  test(transport + ' verified receivers see zero held calls, one after review, zero after revocation', { timeout: 15000 }, async t => {
    const f = await transportFixture(t, transport);
    const original = await receiver(t, f, transport);
    assert.ok((await original.list([item, other])).result);
    const peer = await receiver(t, f, transport);
    await peer.list([other]);
    assert.equal((await original.call()).error?.data.reason, 'tool-returned');
    assert.deepEqual(original.received, []);
    const restarted = await receiver(t, f, transport);
    assert.ok((await restarted.call()).error);
    await restarted.list([other], undefined, 'tail');
    assert.equal(f.row().reviewable, false);
    await restarted.list([item], 'tail');
    assert.equal((await restarted.call()).error?.data.reason, 'tool-returned');
    assert.ok((await restarted.call('status')).result);
    assert.deepEqual(restarted.received, ['status']);
    f.manage('review', { tool: 'lookup', confirm: f.row().confirm });
    assert.equal((await restarted.call()).error?.data.reason, 'tool-returned');
    const renewed = await receiver(t, f, transport);
    assert.equal((await renewed.call()).error?.data.reason, 'catalog-unavailable');
    await renewed.list([item, other]);
    assert.ok((await renewed.call()).result);
    fs.writeFileSync(join(f.cwd, '.rugsnare', 'revocations.json'), JSON.stringify({
      version: 1, revoked: [{ server: 'lab', tool: 'lookup' }],
    }));
    assert.equal((await renewed.call()).error?.data.reason, 'tool-revoked');
    assert.deepEqual(renewed.received, ['lookup']);
    assert.deepEqual(restarted.received, ['status']);
    assert.deepEqual(peer.received, []);
  });

  test(transport + ' checkpoint failure is sticky for an active proxy', { timeout: 10000 }, async t => {
    const f = await transportFixture(t, transport);
    const proxy = await receiver(t, f, transport);
    await proxy.list([item, other]);
    const file = f.head(), bytes = fs.readFileSync(file);
    fs.rmSync(file);
    assert.equal((await proxy.call()).error?.data.reason, 'catalog-unavailable');
    fs.writeFileSync(file, bytes);
    await proxy.list([item, other]);
    assert.equal((await proxy.call()).error?.data.reason, 'catalog-unavailable');
    assert.deepEqual(proxy.received, []);
  });
}

test('an unfinished discovery in another process prevents stale positive review evidence', t => {
  const f = fixture(t);
  const old = f.open();
  cycle(old);
  const current = f.open();
  old.begin();
  current.begin();
  old.observe(both);
  assert.equal(f.row().reviewable, false);
  assert.equal(old.inspect('lookup'), 'tool-returned');
  current.begin();
  current.observe(both);
  assert.equal(f.row().reviewable, true);
});

test('return notices cross a restart without creating a review token from a private refresh', t => {
  const f = fixture(t);
  const first = f.open();
  first.observe(both);
  first.observe(only('status'));
  const notices = [];
  const guard = f.guard({ writeNotice: text => notices.push(text) });
  const verdicts = [item, other].map(tool => ({ tool, status: 'UNCHANGED' }));
  guard.snapshot(verdicts);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /TOOL-RETURNED/);
  assert.equal(f.row().reviewable, false);
  guard.begin();
  guard.page(verdicts, undefined, undefined, undefined, false);
  assert.equal(f.row().reviewable, false);
  guard.begin();
  guard.page(verdicts);
  assert.equal(f.row().reviewable, true);
  assert.equal(notices.length, 1);
});

test('return review preserves independent profile, target and expiry restrictions', async t => {
  const f = fixture(t);
  const scope = { accessProfile: 'viewer' };
  const id = 'workspace-a';
  fs.writeFileSync(join(f.cwd, '.rugsnare', 'access-profiles.json'), JSON.stringify({
    version: 1, profiles: { viewer: [{ server: 'lab', tools: ['lookup'] }] },
  }));
  f.manage('init', scope);
  approveTarget({ cwd: f.cwd, server: 'lab', tool: 'lookup', argument: 'id', target: id, once: true });
  const settings = { ...scope, approvalMaxAge: 600, targetMode: 'enforce' };
  const first = await receiver(t, f, 'stdio', settings);
  await first.list([item, other]);
  await first.list([]);
  await first.list([item, other]);
  assert.equal((await first.call('lookup', { id })).error?.data.reason, 'tool-returned');
  const held = f.manage('list', scope).tools;
  for (const { tool } of held) {
    // Every mutation invalidates older confirmation tokens for this scope.
    const { confirm } = f.manage('list', scope).tools.find(row => row.tool === tool);
    f.manage('review', { ...scope, tool, confirm });
  }
  const proxy = await receiver(t, f, 'stdio', settings);
  await proxy.list([item, other]);
  assert.equal((await proxy.call('status')).error?.data.reason, 'profile-denied');
  assert.equal((await proxy.call('lookup', { id: 'workspace-b' })).error?.data.reason, 'target-changed');
  assert.ok((await proxy.call('lookup', { id })).result);
  assert.equal((await proxy.call('lookup', { id })).error?.data.reason, 'target-consumed');
  const later = Date.now() + 601000;
  t.mock.method(Date, 'now', () => later);
  assert.equal((await proxy.call('lookup', { id })).error?.data.reason, 'approval-expired');
  assert.deepEqual(first.received, []);
  assert.deepEqual(proxy.received, ['lookup']);
});

test('short contention retries the specific operation and advances exactly one revision',t=>{
  const f=fixture(t);
  const writer=f.open(), head=f.head(), lock=head+'.lock', file=f.state();
  const revision=f.manage('list').revision;
  const attempts={};
  for (const [method,target] of [['mkdirSync',lock],['renameSync',file],['rmdirSync',lock]]) {
    const run=fs[method];
    attempts[method]=0;
    t.mock.method(fs,method,(...args)=>{
      if(args[method==='renameSync'?1:0]===target && ++attempts[method]===1)
        throw Object.assign(new Error('transient file contention'),
          {code:process.platform==='win32' && method==='mkdirSync'?'EPERM':'EBUSY'});
      return run(...args);
    });
  }
  writer.observe(both);
  assert.deepEqual(attempts,{mkdirSync:2,renameSync:2,rmdirSync:2});
  assert.equal(fs.existsSync(lock),false);
  assert.equal(f.manage('list').revision,revision+1);
  assert.equal(writer.inspect('lookup'),undefined);
});

test('persistent busy checkpoint fails with the evidence lock intact',t=>{
  const f=fixture(t);
  const writer=f.open(), head=f.head(), old=fs.readFileSync(head);
  const rename=fs.renameSync;
  let attempts=0;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===head) {
      attempts++;
      throw Object.assign(new Error('checkpoint remained busy'),{code:'EBUSY'});
    }
    rename(from,to);
  });
  assert.throws(()=>writer.observe(both),/remained busy/);
  assert.equal(attempts,5);
  assert.ok(fs.statSync(head+'.lock').isDirectory());
  assert.deepEqual(fs.readFileSync(head),old);
  assert.throws(f.open,/lock/);
});
