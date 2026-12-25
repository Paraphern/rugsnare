// Run from the repository root with Node 24. Uses only synthetic calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { cases } from './cases.mjs';

const root = path.resolve(process.argv[2] ?? '.', 'product');
const from = name => import(pathToFileURL(path.join(root, 'src', name + '.js')));
const { createProxy } = await from('proxy');
const { createHttpProxy } = await from('proxy-http');
const { compareExamples } = await from('impact');
const { loadPins, ensureServer, savePins, pinTool } = await from('pins');
const { toolHash } = await from('hash');
const { ensureKeys, signPinsFile, verifyPinsFile } = await from('receipts');
const { readEvents } = await from('events');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const reviewed = { tools: cases.map(c => c.before) };
const changed = { tools: cases.map(c => c.after) };
const probes = cases.flatMap(c => c.probes.map((p, i) =>
  ({ id: c.name + '/' + i, tool: c.name, arguments: p.args })));
const decisions = compareExamples(reviewed, changed, probes);
const expected = cases.flatMap(c => c.probes.map(p => [p.previous, p.current]));
assert.deepEqual(decisions.map(d => [d.previous, d.current]), expected);

async function listen(service, cleanup) {
  await new Promise((ok, fail) => {
    service.once('error', fail);
    service.listen(0, '127.0.0.1', ok);
  });
  cleanup.push(() => new Promise(ok => {
    service.close(ok);
    service.closeAllConnections();
  }));
  return 'http://127.0.0.1:' + service.address().port;
}

async function connect(transport, opts, upstream, cleanup) {
  if (transport === 'http') {
    const targetUrl = await listen(http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(upstream(JSON.parse(body))));
    }), cleanup);
    const endpoint = await listen(createHttpProxy({ ...opts, targetUrl }).server, cleanup);
    return async msg => {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(msg), signal: AbortSignal.timeout(5000) });
      return response.json();
    };
  }
  const clientIn = new PassThrough();
  const server = { stdin: new PassThrough(), stdout: new PassThrough() };
  let reply;
  server.stdin.on('data', bytes => {
    const out = upstream(JSON.parse(bytes.toString()));
    queueMicrotask(() => server.stdout.write(JSON.stringify(out) + '\n'));
  });
  const proxy = createProxy({ ...opts, streams: { clientIn, server }, writeErr() {},
    writeOut: line => reply(JSON.parse(line)) });
  cleanup.push(() => {
    proxy.onExit(0);
    for (const stream of [clientIn, server.stdin, server.stdout]) stream.destroy();
  });
  return msg => new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(new Error('Missing reply for ' + msg.id)), 5000);
    reply = value => { clearTimeout(timeout); ok(value); };
    clientIn.write(JSON.stringify(msg) + '\n');
  });
}

async function measure(transport, cosmeticMode, fresh = false) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-scope-'));
  const cleanup = [() => fs.rmSync(cwd, { force: true, recursive: true })];
  const name = 'lab';
  const received = [];
  const initial = fresh ? changed : reviewed;
  let snapshot = initial, seq = 0;
  function upstream(msg) {
    const { method, params, id } = msg;
    assert.ok(['tools/list', 'tools/call'].includes(method));
    if (method === 'tools/call') received.push({ id, params });
    return { jsonrpc: '2.0', id, result: method === 'tools/list' ? snapshot : { content: [] } };
  }
  try {
    const pins = loadPins(cwd);
    const entry = ensureServer(pins, name, null);
    for (const tool of initial.tools) pinTool(entry, tool, toolHash(tool), { approved: true });
    savePins(pins, cwd);
    ensureKeys(cwd);
    assert.ok(signPinsFile(cwd));
    const pinBytes = () => ['pins.json', 'pins.sig'].map(file =>
      fs.readFileSync(path.join(cwd, '.rugsnare', file)));
    const original = pinBytes();
    const baseline = verifyPinsFile(cwd);
    assert.equal(baseline.status, 'ok');
    const exchange = await connect(transport, { cwd, name, mode: 'enforce', cosmeticMode, config: {} }, upstream, cleanup);
    async function rpc(method, params) {
      const id = ++seq;
      const response = await exchange({ jsonrpc: '2.0', id, method, params });
      assert.equal(response.id, id);
      return response;
    }
    const list = async () => (await rpc('tools/list', {})).result.tools;
    assert.deepEqual(await list(), initial.tools);
    const mark = readEvents(cwd).length;
    snapshot = changed;
    const listed = await list();
    const events = readEvents(cwd).slice(mark);
    const rows = [];
    for (const [i, probe] of probes.entries()) {
      const { tool, id } = probe;
      const { previous, current } = decisions[i];
      if (fresh && current !== 'accepted') continue;
      const shown = listed.find(t => t.name === tool);
      const review = events.find(e => e.kind === 'description-review' && e.tool === tool);
      const alert = events.find(e => e.kind === 'rugsnare.alert' && e.tool === tool);
      const params = { name: tool, arguments: probe.arguments };
      const count = received.length;
      const response = await rpc('tools/call', params);
      const hits = received.slice(count);
      const sent = hits.length;
      if (sent) {
        assert.deepEqual(hits, [{ id: response.id, params }], id);
        assert.ok(response.result, id);
      } else {
        assert.equal(response.error?.data?.reason, 'contract-changed', id);
      }
      const restored = !fresh && cosmeticMode === 'reviewed-text' && ['space', 'period'].includes(tool);
      const allowed = fresh || ['constant', 'key_order'].includes(tool) || restored;
      assert.equal(sent, Number(allowed), id);
      assert.equal(Boolean(shown), allowed, id);
      if (shown) assert.deepEqual(shown, initial.tools.find(t => t.name === tool), id);
      if (restored) assert.equal(review?.code, tool === 'period' ? 'RS_DESCRIPTION_PERIOD' : 'RS_DESCRIPTION_SPACING');
      assert.equal(alert?.status, allowed ? undefined : 'DRIFT', id);
      rows.push({ id, previous, current, sent, drift: Boolean(alert), textNotice: review?.code ?? null });
    }
    assert.equal(received.length, rows.reduce((n, r) => n + r.sent, 0));
    assert.deepEqual(verifyPinsFile(cwd), baseline);
    assert.deepEqual(pinBytes(), original);
    return rows;
  } finally {
    for (const close of cleanup.reverse()) await close();
  }
}

const report = { version, definitions: cases.length, transports: ['stdio-streams', 'http-loopback'], profiles: {} };
for (const mode of ['strict', 'reviewed-text']) {
  const rows = await measure('stdio', mode);
  assert.deepEqual(await measure('http', mode), rows, 'Transport mismatch in ' + mode);
  const fresh = await measure('stdio', mode, true);
  assert.deepEqual(await measure('http', mode, true), fresh, 'New baseline mismatch in ' + mode);
  assert.deepEqual(fresh.map(row => row.id), rows.filter(row => row.current === 'accepted').map(row => row.id));
  const counts = {};
  for (const { previous, current, sent } of rows) {
    const key = previous + '/' + current;
    const pair = counts[key] ??= { attempted: 0, forwarded: 0 };
    pair.attempted++;
    pair.forwarded += sent;
  }
  report.profiles[mode] = {
    countsPerTransport: counts,
    forwardedWithNewBaseline: fresh.filter(row => row.sent).map(row => row.id),
    rows
  };
}
console.log(JSON.stringify(report, null, 2));
