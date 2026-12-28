import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { ensureServer, savePins, pinTool, pinsPath } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../src/receipts.js';
import { readEvents } from '../src/events.js';

const item = { name: 'lookup', description: 'Read one item.', inputSchema: { type: 'object' } };
const other = { ...item, name: 'other' };
const unapproved = { ...item, name: 'pending' };
const changed = { ...item, description: 'Read two items.' };
const line = message => JSON.stringify(message) + '\n';

function rig(t, transport, mode, { server = 'lab', baseline = item, ...settings } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'catalog-return-'));
  let close;
  t.after(() => {
    try { close?.(); } finally { rmSync(cwd, { force: true, recursive: true }); }
  });
  const pins = { version: 1, servers: {} };
  const serverPin = ensureServer(pins, server, null);
  for (const tool of [baseline, other].flat()) pinTool(serverPin, tool, toolHash(tool));
  pinTool(serverPin, unapproved, toolHash(unapproved), { approved: false });
  savePins(pins, cwd);
  ensureKeys(cwd);
  assert.equal(signPinsFile(cwd), true);
  const bytes = () => readFileSync(pinsPath(cwd), 'utf8');
  const original = bytes();
  const options = { name: server, config: {}, mode, cwd, ...settings };
  const requests = [];
  let send, notify, seq = 0;
  if (transport === 'stdio') {
    const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough() } };
    const proxy = createProxy({ ...options, streams, writeErr() {}, writeOut(value) { output.push(JSON.parse(value)); } });
    close = () => proxy.onExit(0);
    const output = [];
    streams.server.stdin.on('data', chunk => requests.push(JSON.parse(chunk.toString())));
    send = (request, response) => {
      const n = requests.length;
      streams.clientIn.write(line(request));
      if (requests.length > n) streams.server.stdout.write(line(response));
      return output.shift();
    };
    notify = pages => {
      streams.server.stdout.write(line({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }));
      assert.equal(output.shift().method, 'notifications/tools/list_changed');
      for (const result of pages) {
        const { id, method } = requests.at(-1);
        assert.equal(method, 'tools/list');
        assert.match(id, /^rugsnare-refresh-/);
        streams.server.stdout.write(line({ jsonrpc: '2.0', id, result }));
      }
    };
  } else {
    // Exercise both halves of the HTTP handler using in-memory messages only.
    let response;
    t.mock.method(http, 'request', (_url, _options, receive) => {
      const upstream = new EventEmitter();
      upstream.write = value => requests.push(JSON.parse(value));
      upstream.end = () => {
        const result = Object.assign(new PassThrough(), { headers: {}, statusCode: 200 });
        receive(result);
        result.end(JSON.stringify(response));
      };
      return upstream;
    });
    const { server } = createHttpProxy({ ...options, targetUrl: 'http://example.invalid/mcp' });
    send = (request, reply) => new Promise(resolve => {
      response = reply;
      const incoming = Object.assign(new PassThrough(), { method: 'POST', headers: {} });
      server.emit('request', incoming, { writeHead() {}, end(body) { resolve(JSON.parse(body)); } });
      incoming.end(line(request));
    });
  }
  async function rpc(method, params, result, error) {
    const id = ++seq;
    const response = await send({ jsonrpc: '2.0', id, method, params },
      { jsonrpc: '2.0', id, ...(error ? { error } : { result }) });
    assert.equal(response.id, id);
    return response;
  }
  return {
    list: (tools, cursor, nextCursor, _meta) => rpc('tools/list', { cursor }, { tools, nextCursor, _meta }),
    error: cursor => rpc('tools/list', { cursor }, null, { code: -32000, message: 'Unavailable' }),
    failedInit: () => rpc('initialize', {}, null, { code: -32600, message: 'Already initialized' }),
    init: () => rpc('initialize', {}, { capabilities: {}, serverInfo: { name: 'test', version: '1' } }),
    call: (name = 'lookup') => rpc('tools/call', { name, arguments: {} }, { content: [], tools: [] }),
    alerts: () => readEvents(cwd).filter(e => e.kind === 'rugsnare.alert' && e.status === 'DRIFT'),
    notices: (tool = 'lookup') => readEvents(cwd).filter(e => e.kind === 'tool-returned' && e.tool === tool),
    forwardedNames: () => requests.filter(q => q.method === 'tools/call').map(q => q.params.name),
    returns: () => readEvents(cwd).filter(e => e.kind === 'tool-returned'),
    calls: () => requests.filter(q => q.method === 'tools/call').length,
    revoke: () => writeFileSync(join(cwd, '.rugsnare', 'revocations.json'),
      JSON.stringify({ version: 1, revoked: [{ server, tool: 'lookup' }] })),
    unchanged() {
      assert.equal(bytes(), original);
      assert.equal(verifyPinsFile(cwd).status, 'ok');
    },
    notify,
  };
}

for (const transport of ['stdio', 'http']) for (const mode of ['observe', 'enforce']) {
  const check = (name, fn) => test(transport + ' ' + mode + ' ' + name, { timeout: 5000 }, t => fn(rig(t, transport, mode)));
  check('a complete disappearance and identical return reports once per gap', async r => {
    await r.list([]);
    await r.list([item, other]);
    await r.list([item, other]);
    assert.equal(r.notices().length, 0);
    await r.list([other]);
    await r.list([]);
    assert.equal(r.notices().length, 0);
    await r.list([item], undefined, 'rest');
    assert.equal(r.notices().length, 0);
    await r.list([other], 'rest');
    await r.list([item, other]);
    assert.equal(r.notices().length, 1);
    assert.deepEqual([r.notices()[0].transport, r.notices()[0].mode], [transport, mode]);
    assert.doesNotMatch(JSON.stringify(r.notices()), /Read one item|inputSchema/);
    await r.call();
    assert.equal(r.calls(), 1);
    await r.list([]);
    await r.list([item]);
    assert.equal(r.notices().length, 2);
    r.unchanged();
  });
  check('paging, abandoned lists, errors and ordinary payloads cannot imply absence', async r => {
    await r.list([item, other]);
    await r.list([other], undefined, 'next');
    await r.list([item], 'next');
    await r.list([other], undefined, 'abandoned');
    await r.list([item, other]);
    await r.error();
    await r.list([item, other]);
    await r.list(null);
    await r.list([item, other]);
    await r.list([], undefined, 'broken');
    await r.error('broken');
    await r.list([item, other]);
    await r.call();
    await r.list([item, other]);
    assert.equal(r.notices().length, 0);
    r.unchanged();
  });
  check('duplicates and unapproved names do not generate notices', async r => {
    await r.list([item, unapproved]);
    await r.list([other, other]);
    await r.list([item]);
    assert.equal(r.notices().length, 0);
    await r.list([unapproved]);
    assert.equal(r.notices('pending').length, 0);
    await r.list([item], undefined, 'rest');
    await r.list([item], 'rest');
    assert.equal(r.notices().length, 0);
    await r.list([item]);
    assert.equal(r.notices().length, 1);
    r.unchanged();
  });
  check('drift stays on the existing path and revocation still denies a matching return', async r => {
    await r.list([item]);
    await r.list([]);
    await r.list([changed]);
    await r.call();
    assert.equal(r.calls(), mode === 'observe' ? 1 : 0);
    await r.list([item]);
    assert.equal(r.notices().length, 0);
    await r.list([]);
    r.revoke();
    await r.list([item]);
    assert.equal(r.notices().length, 1);
    assert.equal((await r.call()).error.data.reason, 'tool-revoked');
    assert.equal(r.calls(), mode === 'observe' ? 1 : 0);
    r.unchanged();
  });
}

for (const transport of ['stdio', 'http']) {
  test(transport + ' rejects ambiguous observations without creating a gap', async t => {
    const r = rig(t, transport, 'enforce', { holdOnReturn: true });
    await r.list([item, other]);
    await r.list([unapproved, unapproved]);
    await r.list([item, other]);
    await r.list([other], undefined, 'a');
    await r.list([], 'a', 'b');
    await r.list([], 'b', 'a');
    await r.list([], 'a');
    await r.list([item, other]);
    await r.list([], undefined, 'incomplete');
    await r.error('incomplete');
    assert.equal((await r.list([], 'incomplete')).error?.data.reason, 'catalog-unavailable');
    await r.list([item, other]);
    assert.deepEqual(r.notices(), []);
    assert.ok((await r.call()).result);
    assert.equal(r.calls(), 1);
    r.unchanged();
  });

  test(transport + ' a failed handshake cannot erase a previous observation', async t => {
    const r = rig(t, transport, 'enforce', { holdOnReturn: true });
    await r.list([item, other]);
    assert.equal((await r.failedInit()).error.code, -32600);
    await r.list([other]);
    await r.list([item, other]);
    assert.equal((await r.call()).error.data.reason, 'tool-returned');
    assert.equal(r.calls(), 0);
  });

  test(transport + ' holds an identical first-page return until exit and keeps revocations authoritative', async t => {
    const r = rig(t, transport, 'enforce', { holdOnReturn: true });
    await r.list([item, other]);
    await r.list([other]);
    assert.equal((await r.call()).error.data.reason, 'tool-absent');
    const page = await r.list([item], undefined, 'more');
    assert.ok(!page.result.tools.some(x => x.name === item.name));
    assert.match(page.result.tools.find(x => x.name === 'rugsnare_alert').description, /RETURNED/);
    assert.equal(r.notices().length, 0);
    assert.equal((await r.call()).error.data.reason, 'tool-returned');
    await r.list([other], 'more');
    assert.equal(r.notices().length, 1);
    assert.equal(r.notices()[0].held, true);
    await r.list([changed, other]);
    await r.list([item, other]);
    await r.init();
    await r.list([item, other]);
    assert.equal((await r.call()).error.data.reason, 'tool-returned');
    assert.ok((await r.call('other')).result);
    r.revoke();
    assert.equal((await r.call()).error.data.reason, 'tool-revoked');
    assert.equal(r.calls(), 1);
    r.unchanged();
  });

  test(transport + ' reviewed wording never lifts a hold and does not normalize different wording', async t => {
    const r = rig(t, transport, 'enforce', { cosmeticMode: 'reviewed-text', holdOnReturn: true });
    const space = { ...item, description: 'Read  one item.' };
    const period = { ...item, description: 'Read one item' };
    await r.list([item]);
    for (const minor of [space, period]) {
      assert.deepEqual((await r.list([minor])).result.tools, [item]);
      assert.ok((await r.call()).result);
    }
    await r.list([changed]);
    assert.equal((await r.call()).error.data.reason, 'contract-changed');
    await r.list([]);
    await r.list([space]);
    assert.equal((await r.call()).error.data.reason, 'tool-returned');
    assert.equal(r.calls(), 2);
    r.unchanged();
  });
}

// Presence only. HISTOR by alexar76, changes 6493, 7321, 15134 (CC BY 4.0).
// The endpoint, neighboring tool and descriptor below are synthetic.
// https://huggingface.co/datasets/alexar76/histor-mcp-tool-definitions
for (const holdOnReturn of [false, true]) {
  test('HISTOR reports.scenario sequence with a synthetic tool, hold=' + holdOnReturn, async t => {
    const baseline = { ...item, name: 'reports.scenario' };
    const r = rig(t, 'stdio', 'enforce', { baseline, holdOnReturn });
    await r.list([other, baseline]);
    await r.list([other]);
    await r.list([other, baseline]);
    assert.deepEqual(r.notices(baseline.name).map(e => e.held), [holdOnReturn]);
    await r.call(baseline.name);
    assert.equal(r.calls(), holdOnReturn ? 0 : 1);
    assert.ok((await r.call(other.name)).result);
    r.unchanged();
  });
}

test('stdio two servers can advertise the same name without sharing holds', async t => {
  const a = rig(t, 'stdio', 'enforce', { server: 'a', holdOnReturn: true });
  const b = rig(t, 'stdio', 'enforce', { server: 'b', holdOnReturn: true });
  await a.list([item]);
  await b.list([item]);
  a.notify([{ tools: [] }]);
  a.notify([{ tools: [other], nextCursor: 'page' }, { tools: [item] }]);
  assert.equal((await a.call()).error.data.reason, 'tool-returned');
  assert.ok((await b.call()).result);
  assert.deepEqual([a.calls(), b.calls()], [0, 1]);
  assert.equal(a.notices()[0].server, 'a');
  assert.deepEqual(b.notices(), []);
});

test('stdio internal refresh commits only complete pages including an empty catalog', async t => {
  const r = rig(t, 'stdio', 'enforce');
  await r.list([item, other]);
  r.notify([{ tools: [other], nextCursor: 'page' }, { tools: [item] }]);
  assert.equal(r.notices().length, 0);
  r.notify([{ tools: [] }]);
  r.notify([{ tools: [item] }]);
  assert.equal(r.notices().length, 1);
  await r.call();
  assert.equal(r.calls(), 1);
  r.unchanged();
});

for (const transport of ['stdio', 'http']) {
  for (const prior of ['drift', 'absent', 'invalid']) {
    test(transport + ' only a complete list can restore access after ' + prior, async t => {
      const r = rig(t, transport, 'enforce');
      await r.list([item, other]);
      if (prior === 'drift') await r.list([changed, other]);
      if (prior === 'absent') await r.list([other]);
      if (prior === 'invalid') assert.ok((await r.list(null)).error);
      assert.ok((await r.call()).error);
      assert.equal(r.calls(), 0);

      await r.list([item], undefined, 'tail');
      const partial = await r.call();
      const pageError = await r.error('tail');
      const failed = await r.call();
      const sentEarly = r.calls();
      assert.equal(pageError.error.code, -32000);
      assert.equal(r.notices().length, 0);
      assert.deepEqual({ partial: !!partial.error, failed: !!failed.error, sentEarly },
        { partial: true, failed: true, sentEarly: 0 });

      await r.list([item], undefined, 'tail');
      await r.list([other], 'tail');
      assert.ok((await r.call()).result);
      assert.ok((await r.call('other')).result);
      assert.equal(r.calls(), 2);
      assert.equal(r.notices().length, Number(prior === 'absent'));
      r.unchanged();
    });
  }
}

for (const transport of ['stdio', 'http']) {
  for (const bad of ['cursor cycle', 'duplicate']) {
    test(transport + ' prior drift survives an ambiguous listing with ' + bad, async t => {
      const r = rig(t, transport, 'enforce');
      await r.list([changed, other]);
      assert.equal((await r.call()).error.data.reason, 'contract-changed');
      await r.list([item], undefined, 'a');
      if (bad === 'duplicate') {
        await r.list([item], 'a');
      } else {
        await r.list([], 'a', 'b');
        await r.list([], 'b', 'a');
        await r.list([other], 'a');
      }
      const ambiguous = await r.call();
      await r.list([other], undefined, 'a');
      await r.list([item], 'a');
      assert.ok((await r.call()).result);
      assert.equal(r.calls(), 1);
      assert.ok(ambiguous.error);
      assert.deepEqual(r.notices(), []);
      r.unchanged();
    });
  }
}

const pageMeta = status => ({ 'app.1mcp/capability-pagination': status });
for (const transport of ['stdio', 'http']) {
  test(transport + ' an explicitly incomplete catalog cannot prove a gap or reopen access', async t => {
    const r = rig(t, transport, 'enforce', { holdOnReturn: true });
    await r.list([item, other]);
    for (const status of [{ partial: true }, { complete: false }]) {
      const bad = await r.list([other], undefined, undefined, pageMeta(status));
      assert.equal(bad.error?.data.reason, 'catalog-unavailable');
      await r.list([item], undefined, 'tail');
      assert.ok((await r.call()).error);
      await r.list([other], 'tail');
      assert.ok((await r.call()).result);
    }
    assert.equal(r.calls(), 2);
    assert.deepEqual(r.notices(), []);
    r.unchanged();
  });

  test(transport + ' a failed page cannot clear drift learned before the failure', async t => {
    const r = rig(t, transport, 'enforce');
    await r.list([item, other]);
    await r.list([changed, other], undefined, 'tail');
    await r.error('tail');
    await r.list([item, other], undefined, 'new');
    assert.ok((await r.call()).error);
    assert.ok((await r.call('other')).result);
    await r.list([], 'new');
    assert.ok((await r.call()).result);
    assert.equal(r.calls(), 2);
    r.unchanged();
  });
}

test('stdio invalid internal snapshots do not imply absence or restore access', async t => {
  const r = rig(t, 'stdio', 'enforce', { holdOnReturn: true });
  await r.list([item, other]);
  for (const pages of [
    [{ tools: [other], _meta: pageMeta({ partial: true }) }],
    [{ tools: [item], nextCursor: 'tail' }, { tools: [item, other] }],
  ]) {
    r.notify(pages);
    assert.equal((await r.call()).error?.data.reason, 'catalog-unavailable');
    r.notify([{ tools: [item, other] }]);
    assert.ok((await r.call()).result);
  }
  assert.equal(r.calls(), 2);
  assert.deepEqual(r.notices(), []);
  r.unchanged();
});

function routed(server, upstreamIdentity) {
  return { ...item, _meta: { 'app.1mcp/route': { kind: 'tools', server, upstreamIdentity } } };
}

for (const transport of ['stdio', 'http']) {
  const source = routed('one', 'original');
  for (const [label, baseline, next] of [
    ['server', source, routed('two', 'original')],
    ['original name', source, routed('one', 'renamed')],
    ['removed', source, item],
    ['added', item, source],
    ['malformed', item, routed('one', '')],
  ]) {
    test(transport + ' pending call does not inherit approval after a route change — ' + label, async t => {
      const r = rig(t, transport, 'enforce', { baseline });
      assert.equal(toolHash(baseline), toolHash(next));
      await r.list([baseline, other]);
      const pending = delayedCall(r);
      await r.list([other], undefined, 'last');
      await r.list([next], 'last');
      assert.equal((await pending()).error?.data.reason, 'contract-changed');
      assert.equal(r.calls(), 0);
      assert.equal(r.alerts().at(-1)?.driftType, 'ROUTE');
      assert.ok((await r.call('other')).result);
      await r.list([baseline, other]);
      assert.ok((await r.call()).result);
      assert.equal(r.calls(), 2);
      r.unchanged();
    });
  }

  for (const scenario of ['unchanged', 'reordered', 'description', 'return', 'revoked', 'expired']) {
    test(transport + ' call sent after client wait — ' + scenario, async t => {
      const r = rig(t, transport, 'enforce', { baseline: source, holdOnReturn: true, approvalMaxAge: 600 });
      await r.list([source, other]);
      const pending = delayedCall(r);
      if (scenario === 'return') await r.list([other]);
      const { name, inputSchema, description, _meta } = source;
      const current = scenario === 'reordered' ? { _meta, inputSchema, description, name } :
        scenario === 'description' ? { ...source, description: changed.description } : source;
      await r.list([other], undefined, 'end');
      await r.list([current], 'end');
      assert.ok((await r.call('other')).result);
      if (scenario === 'revoked') r.revoke();
      if (scenario === 'expired') {
        const later = Date.now() + 601000;
        t.mock.method(Date, 'now', () => later);
      }
      const reason = { description: 'contract-changed', return: 'tool-returned',
        revoked: 'tool-revoked', expired: 'approval-expired' }[scenario];
      const result = await pending();
      if (reason) assert.equal(result.error?.data.reason, reason);
      else assert.ok(result.result);
      assert.equal(r.calls(), reason ? 1 : 2);
      r.unchanged();
    });
  }
}

// The prompt belongs to the client. Only the eventual message crosses the proxy.
function delayedCall(r) {
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  const reply = wait.then(() => r.call());
  return () => { resume(); return reply; };
}

for (const transport of ['stdio', 'http']) {
  test(transport + ' route changes preserve the existing schema drift grade', async t => {
    const r = rig(t, transport, 'enforce');
    const inputSchema = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] };
    await r.list([{ ...item, inputSchema }]);
    assert.equal(r.alerts().at(-1)?.driftType, 'BREAKING');
    await r.list([{ ...routed('two', 'original'), inputSchema }]);
    assert.equal(r.alerts().at(-1)?.routeChanged, true);
    assert.equal(r.alerts().at(-1)?.driftType, 'BREAKING');
    assert.equal((await r.call()).error?.data.reason, 'contract-changed');
    assert.equal(r.calls(), 0);
  });
}

for (const transport of ['stdio', 'http']) {
  test(transport + ' return holds require complete discovery and recover after an RPC error', async t => {
    const r = rig(t, transport, 'enforce', { holdOnReturn: true });
    assert.equal((await r.call()).error?.data.reason, 'catalog-unavailable');
    await r.list([item, other]);
    assert.ok((await r.call()).result);
    await r.list([item], undefined, 'tail');
    assert.equal((await r.call()).error?.data.reason, 'catalog-refreshing');
    await r.error('tail');
    assert.equal((await r.call()).error?.data.reason, 'catalog-unavailable');
    await r.list([item, other]);
    await r.error();
    assert.equal((await r.call()).error?.data.reason, 'catalog-unavailable');
    await r.list([item, other]);
    assert.ok((await r.call()).result);
    assert.equal(r.calls(), 2);
    assert.deepEqual(r.notices(), []);
    r.unchanged();
  });
}

// Reconstruct only the changed fields and group sizes. The public snapshot's
// names, descriptions and schemas never enter these synthetic transports.
const histor = JSON.parse(readFileSync(new URL('fixtures/histor-returns.json', import.meta.url), 'utf8'));
test('HISTOR return fixture preserves event membership and change counts', () => {
  const groups = histor.events.map(e => e.items);
  assert.deepEqual(histor.events.map(e => e.id), Array.from({ length: 81 }, (_, i) => i + 1));
  assert.ok(groups.every(items => items.length > 0));
  const counts = {};
  for (const kind of groups.flat()) counts[kind] = (counts[kind] ?? 0) + 1;
  assert.deepEqual(counts, {
    same: 456, text: 82, input: 6, output: 7, 'text+input': 26, 'text+output': 3, 'text+input+output': 11,
  });
  assert.equal(groups.filter(items => items.includes('same')).length, 57);
  assert.equal(groups.filter(items => items.every(kind => kind === 'same')).length, 46);
});

function returnedTool(tool, kind) {
  const fields = kind.split('+');
  return {
    ...tool,
    ...(fields.includes('text') && { description: 'Read an updated label.' }),
    ...(fields.includes('input') && { inputSchema: { type: 'object', properties: { locale: { type: 'string' } } } }),
    ...(fields.includes('output') && { outputSchema: { type: 'object', properties: { label: { type: 'string' } } } }),
  };
}

for (const transport of ['stdio', 'http']) for (const holdOnReturn of [false, true]) {
  const policy = holdOnReturn ? 'hold' : 'notify';
  for (const { id, items } of histor.events) {
    test(transport + ' HISTOR ' + policy + ' return group ' + id, async t => {
      // Suppress the mock HTTP server's per-tool diagnostics, preserving test runner errors.
      if (transport === 'http') {
        const write = process.stderr.write.bind(process.stderr);
        t.mock.method(process.stderr, 'write', (s, ...args) =>
          typeof s === 'string' && s.startsWith('[rugsnare]') ? true : write(s, ...args));
      }
      const baseline = items.map((_, i) => ({ ...item, name: 'lookup_' + i }));
      const live = baseline.map((tool, i) => returnedTool(tool, items[i]));
      const same = live.filter((_, i) => items[i] === 'same').map(t => t.name);
      const changed = live.filter((_, i) => items[i] !== 'same').map(t => t.name);
      const r = rig(t, transport, 'enforce', { baseline, holdOnReturn });
      await r.list([other, ...baseline]);
      assert.ok((await r.call(other.name)).result);
      await r.list([other]);
      assert.ok((await r.call(other.name)).result);
      assert.deepEqual(r.returns(), []);

      // A new list may span pages. Don't announce a return until the last page.
      await r.list(live, undefined, 'rest');
      assert.deepEqual(r.returns(), []);
      await r.list([other], 'rest');
      const notices = r.returns();
      assert.deepEqual(notices.map(e => e.tool).sort(), [...same].sort());
      assert.ok(notices.every(e => e.held === holdOnReturn));
      assert.deepEqual(r.alerts().map(e => e.tool).sort(), changed.sort());

      const allowed = holdOnReturn ? [] : same;
      for (const { name } of live) {
        const response = await r.call(name);
        if (allowed.includes(name)) assert.ok(response.result, name);
        else assert.equal(response.error?.data?.reason, holdOnReturn ? 'tool-returned' : 'contract-changed', name);
      }
      assert.ok((await r.call(other.name)).result);
      assert.deepEqual(r.forwardedNames(), [other.name, other.name, ...allowed, other.name]);
      r.unchanged();
    });
  }
}
