import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { createProxy } from '../src/proxy.js';
import { readEvents } from '../src/events.js';
import { ensureServer, loadPins, pinTool, savePins } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { ensureKeys, signPinsFile } from '../src/receipts.js';

const read = { name: 'read', description: 'Read one', inputSchema: { type: 'object' } };
const changed = { ...read, description: 'Read all' };
const other = { ...read, name: 'other' };
const list = (id, cursor) => ({ id, method: 'tools/list', params: { cursor } });
const call = (id, name = 'read') => ({ id, method: 'tools/call', params: { name, arguments: {} } });
const reply = (id, tools, nextCursor) => ({ id, result: { tools, nextCursor } });
const line = msg => JSON.stringify(Array.isArray(msg) ? msg : { jsonrpc: '2.0', ...msg }) + '\n';

function run(t, mode = 'enforce', holdOnReturn = false, cosmeticMode = 'strict') {
  const cwd = fs.mkdtempSync(join(tmpdir(), 'rs-catalog-'));
  const pins = loadPins(cwd);
  const served = ensureServer(pins, 'svc', null);
  for (const def of [read, other]) pinTool(served, def, toolHash(def));
  savePins(pins, cwd);
  if (holdOnReturn || cosmeticMode === 'reviewed-text') {
    ensureKeys(cwd);
    assert.equal(signPinsFile(cwd), true);
  }
  fs.writeFileSync(join(cwd, '.rugsnare', 'policies.json'), JSON.stringify({ rules: [], disabled: ['disabled'] }));
  const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough() } };
  const output = [], wire = [];
  streams.server.stdin.on('data', chunk => wire.push(JSON.parse(chunk.toString())));
  const proxy = createProxy({ cwd, name: 'svc', mode, holdOnReturn, cosmeticMode, streams, config: {},
    writeOut: line => output.push(JSON.parse(line)), writeErr() {} });
  t.after(() => {
    proxy.onExit(0);
    fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 3 });
  });
  return { cwd, proxy, wire, output, send: m => streams.clientIn.write(line(m)),
    receive: m => streams.server.stdout.write(line(m)) };
}

test('stdio changes the catalog only on a matching list reply', t => {
  const { send, receive, wire, output } = run(t);
  send(list(1));
  receive(reply(1, [changed, other]));
  send(call(2, 'other'));
  receive({ id: 2, result: { content: [], tools: [read] } });
  assert.deepEqual(output.at(-1).result.tools, [read]);
  receive(reply(90, [read]));
  send(call(3));
  assert.equal(output.at(-1).error.data.reason, 'contract-changed');
  assert.deepEqual(wire.map(m => m.id), [1, 2]);
});

test('stdio rejects obsolete lists and stale pages, and drops removed names', t => {
  const { send, receive, wire, output } = run(t);
  send(list(1));
  send(list(2));
  receive(reply(2, [read], 'next'));
  send(list(3, 'next'));
  receive(reply(3, [other]));
  send(call(4));
  receive({ id: 4, result: { content: [] } });
  send(list(5));
  receive(reply(5, [other]));
  receive(reply(1, [read]));
  assert.equal(output.at(-1).error.data.reason, 'catalog-unavailable');
  send(list(6, 'next'));
  receive(reply(6, [read]));
  assert.equal(output.at(-1).error.data.reason, 'catalog-unavailable');
  send(call(7));
  assert.equal(output.at(-1).error.data.reason, 'tool-absent');
  send(call(8, 'other'));
  assert.deepEqual(wire.filter(m => m.method === 'tools/call').map(m => m.id), [4, 8]);
});

test('stdio keeps a conflicting name quarantined across pages until a fresh listing', t => {
  const { send, receive, wire, output } = run(t);
  send(list(1));
  receive(reply(1, [changed], 'next'));
  send(list(2, 'next'));
  receive(reply(2, [read]));
  assert.equal(output.at(-1).result.tools[0].name, 'rugsnare_alert');
  send(call(3));
  assert.equal(output.at(-1).error.data.reason, 'contract-changed');
  send(list(4));
  receive(reply(4, [read]));
  send(call(5));
  assert.deepEqual(wire.filter(m => m.method === 'tools/call').map(m => m.id), [5]);
});

test('stdio reports malformed replies once, without echoing the payload or changing call evidence', t => {
  const { send, receive, output, proxy, cwd } = run(t);
  send(call(1));
  receive({ id: 1, result: {}, error: { code: 10, message: 'PRIVATE' } });
  proxy.onExit(0);
  assert.equal(output.length, 1);
  assert.equal(output[0].error.data.outcome, 'unknown');
  assert.match(output[0].error.data.action, /before retrying/);
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE/);
  assert.deepEqual(readEvents(cwd).filter(e => e.kind === 'call-outcome').map(e => e.status), ['unknown-no-valid-response']);
});

test('stdio rejects overlapping request IDs and malformed catalogs until a valid listing', t => {
  const { send, receive, output, wire } = run(t);
  send(list(1));
  send(call(1));
  assert.equal(output.at(-1).error.data.reason, 'invalid-request');
  receive(reply(1, [null]));
  assert.equal(output.at(-1).error.data.reason, 'catalog-unavailable');
  send(call(2));
  assert.equal(output.at(-1).error.data.reason, 'catalog-unavailable');
  send(list(3));
  receive(reply(3, [read]));
  send(call(4));
  send(list(4));
  assert.equal(output.at(-1).error.data.reason, 'invalid-request');
  assert.deepEqual(wire.map(m => m.id), [1, 3, 4]);
});

test('stdio observe denies the whole batch for a disabled tool and reports malformed calls', t => {
  const { send, output, wire, cwd } = run(t, 'observe');
  send([call(1), call(2, 'disabled')]);
  assert.equal(output.at(-1).id, null);
  assert.equal(output.at(-1).error.data.reason, 'tool-disabled');
  send({ method: 'tools/call', id: 3 });
  assert.match(output.at(-1).error.message, /params.name/);
  send(call(4));
  assert.deepEqual(wire.map(m => m.id), [4]);
  assert.equal(readEvents(cwd).filter(e => e.kind === 'kill-switch-block').length, 1);
});

for (const hostFirst of [true, false]) for (const source of ['host', 'private', 'neither']) {
  test('stdio refresh and concurrent host listing enforce both snapshots, hostFirst=' + hostFirst + ', drift=' + source, t => {
    const { send, receive, wire, output } = run(t);
    send(list(1)); receive(reply(1, [read, other]));
    receive({ method: 'notifications/tools/list_changed' });
    const refresh = wire.at(-1);
    assert.match(refresh.id, /^rugsnare-refresh-/);
    send(list(2));
    const hostPage = reply(2, [source === 'host' ? changed : read, other]);
    const privatePage = reply(refresh.id, [source === 'private' ? changed : read, other]);
    for (const page of hostFirst ? [hostPage, privatePage] : [privatePage, hostPage]) receive(page);
    assert.ok(output.find(x => x.id === 2)?.result);
    send(call(3));
    send(call(4, 'other'));
    assert.deepEqual(wire.filter(x => x.method === 'tools/call').map(x => x.id), source === 'neither' ? [3, 4] : [4]);
  });
}

test('stdio a reused cursor cannot splice an old page into a newer catalog', t => {
  const { send, receive, wire, output, cwd } = run(t);
  send(list(1)); receive(reply(1, [read, other]));
  send(list(2)); receive(reply(2, [read, other], 'next'));
  send(list(3));                  // A fresh listing is in flight.
  send(list(4, 'next'));          // The cursor still belongs to response 2.
  receive(reply(3, [other], 'next'));
  receive(reply(4, []));
  assert.equal(output.at(-1).error?.data.reason, 'catalog-unavailable');
  send(list(5, 'next')); receive(reply(5, [read]));
  assert.ok(output.at(-1).result);
  send(list(6)); receive(reply(6, [read, other]));
  send(call(7));
  assert.equal(wire.at(-1).id, 7);
  assert.equal(readEvents(cwd).some(e => e.kind === 'tool-returned'), false);
});

for (const partial of [false, true]) {
  const name = partial ? 'partial client paging' : 'client list error';
  test('stdio a complete private listing still observes removal during ' + name, t => {
    const { send, receive, wire, output, cwd } = run(t);
    send(list(1)); receive(reply(1, [read, other]));
    receive({ method: 'notifications/tools/list_changed' });
    const first = wire.at(-1).id;
    send(list(2));
    receive(partial ? reply(2, [other], 'tail')
      : { id: 2, error: { code: -32001, message: 'Unavailable' } });
    receive(reply(first, [other]));
    send(call(3));
    assert.equal(output.at(-1).error.data.reason, 'tool-absent');
    receive({ method: 'notifications/tools/list_changed' });
    receive(reply(wire.at(-1).id, [read, other]));
    assert.equal(readEvents(cwd).filter(e => e.kind === 'tool-returned' && e.tool === 'read').length, 1);
  });
}

test('stdio a private result cannot clear newer host drift before a complete client list', t => {
  const { send, receive, wire, output } = run(t);
  send(list(1)); receive(reply(1, [read, other]));
  receive({ method: 'notifications/tools/list_changed' });
  const refresh = wire.at(-1);
  send(list(2)); receive(reply(2, [changed, other], 'tail'));
  receive(reply(refresh.id, [read, other]));
  send(call(3));
  assert.equal(output.at(-1).error.data.reason, 'contract-changed');
  send(list(4)); receive(reply(4, [read, other], 'tail'));
  send(call(5));
  send(list(6, 'tail')); receive(reply(6, []));
  send(call(7));
  assert.deepEqual(wire.filter(m => m.method === 'tools/call').map(m => m.id), [7]);
});

test('stdio hold waits for current discovery, without waiting on superseded requests', t => {
  const { send, receive, wire, output } = run(t, 'enforce', true);
  send(list(1)); receive(reply(1, [read, other]));
  send(list(2));
  send(call(3));
  assert.equal(output.at(-1).error?.data.reason, 'catalog-refreshing');
  send(list(4)); receive(reply(4, [read, other]));
  send(call(5));
  receive(reply(2, [changed, other]));
  assert.equal(output.at(-1).error?.data.reason, 'catalog-unavailable');
  send(call(6));
  assert.deepEqual(wire.filter(m => m.method === 'tools/call').map(m => m.id), [5, 6]);
});

for (const cosmeticMode of ['strict', 'reviewed-text']) {
  for (const [label, candidate] of [
    ['unchanged', read],
    ['formatting', { ...read, description: 'Read  one' }],
    ['scope change', changed],
  ]) {
    for (let trial = 1; trial <= 10; trial++) {
      test(`stdio inert catalog transition: ${cosmeticMode} / ${label} / ${trial}`, t => {
        const { send, receive, wire, output, cwd } = run(t, 'enforce', false, cosmeticMode);
        send(list(1));
        receive(reply(1, [read, other]));
        send(call(2));
        receive({ id: 2, result: { content: [] } });
        send(list(3));
        receive(reply(3, [candidate, other]));
        send(call(4));
        const allowed = label === 'unchanged' || (label === 'formatting' && cosmeticMode === 'reviewed-text');
        assert.equal(wire.some(m => m.id === 4), allowed);
        if (!allowed) {
          assert.equal(output.at(-1).error.data.reason, 'contract-changed');
          const alerts = readEvents(cwd).filter(e => e.kind === 'rugsnare.alert' && e.status === 'DRIFT');
          assert.equal(alerts.at(-1)?.descriptionReview?.kind, label === 'formatting' ? 'FORMAT_CANDIDATE' : 'REVIEW_REQUIRED');
        }
        else receive({ id: 4, result: { content: [] } });
      });
    }
  }
}

test('mixed wording and annotation drift preserves the review reason on stdio', t => {
  const { send, receive, wire, output, cwd } = run(t);
  send(list(1));
  receive(reply(1, [read, other]));
  send(list(2));
  receive(reply(2, [{ ...changed, annotations: { readOnlyHint: true } }, other]));
  const alert = readEvents(cwd).find(e => e.kind === 'rugsnare.alert' && e.status === 'DRIFT');
  assert.equal(alert.driftType, 'ANNOTATION');
  assert.equal(alert.descriptionReview.kind, 'REVIEW_REQUIRED');
  send(call(3));
  assert.equal(output.at(-1).error.data.reason, 'contract-changed');
  assert.equal(wire.some(m => m.id === 3), false);
});
