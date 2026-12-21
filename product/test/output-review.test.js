import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { createServer } from 'node:http';
import { createCallEvidence } from '../src/call-evidence.js';
import { createOutputReview } from '../src/output-review.js';
import { readEvents } from '../src/events.js';
import { saveVault } from '../src/vault.js';
import { toolHash } from '../src/hash.js';
import { ensureServer, loadPins, pinTool, savePins } from '../src/pins.js';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { ensureKeys, signPinsFile } from '../src/receipts.js';

const schema = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: { items: { type: 'array', items: { type: 'integer', minimum: 1 } } },
};
const ok = { content: [], structuredContent: { items: [1, 2] } };
const mismatch = { content: [], structuredContent: { items: ['private-reply-value'] } };
const reply = (id, result) => ({ jsonrpc: '2.0', id, result });
const call = id => ({ jsonrpc: '2.0', id, method: 'tools/call',
  params: { name: 'lookup', arguments: { secret: 'private-input-value' } } });

function setup(t, outputSchema = schema) {
  const cwd = mkdtempSync(join(tmpdir(), 'rs-output-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  const pins = loadPins(cwd);
  const serverPin = ensureServer(pins, 'lab', null);
  const tool = { name: 'lookup', inputSchema: { type: 'object' },
    ...(outputSchema !== null && { outputSchema: structuredClone(outputSchema) }) };
  const pin = pinTool(serverPin, tool, toolHash(tool));
  const warnings = [];
  const settings = { cwd, server: 'lab', serverPin, transport: 'stdio',
    proxySessionId: 'session', writeNotice: notice => warnings.push(notice) };
  const entry = { tool: 'lookup', callId: 'id', approvedPinHash: pin.hash };
  const reviews = () => readEvents(cwd).filter(e => e.kind === 'output-review');
  return { cwd, settings, pin, pins, entry, reviews, warnings, tool };
}

test('output review uses only the approved structured value, without recording it', t => {
  const { settings, entry, reviews, warnings, pin } = setup(t);
  const review = createOutputReview(settings);
  const valid = Object.freeze(ok);
  assert.equal(review(entry, valid), 'matched');
  assert.equal(review(entry, mismatch), 'mismatch');
  assert.equal(review(entry, { structuredContent: { items: [0] } }), 'mismatch');
  assert.equal(review(entry, { structuredContent: null }), 'mismatch');
  assert.equal(review(entry, { content: [{ type: 'text', text: '{"items":[1]}' }] }), 'missing');
  assert.equal(review(entry, null), 'invalid-result');
  assert.equal(review(entry, { ...ok, isError: 'false' }), 'invalid-result');
  assert.equal(reviews().length, 7);
  assert.ok(reviews().every(e => e.outputHash === pin.outputHash));
  assert.equal(warnings.length, 6);
  assert.ok(warnings.every(w => w.includes('already submitted')));
  assert.doesNotMatch(JSON.stringify({ warnings, events: reviews() }), /private-reply-value/);
});

test('missing, unapproved and inconsistent baselines never earn a match', t => {
  const { settings, entry, pin } = setup(t);
  const baseline = structuredClone(pin);
  for (const edit of [
    { approved: false }, { outputHash: '0'.repeat(64) }, { outputHash: null },
    { outputSchema: undefined }, { hash: null },
  ]) {
    Object.assign(pin, baseline, edit);
    assert.equal(createOutputReview(settings)(entry, ok), 'unavailable');
  }
  Object.assign(pin, baseline);
  const review = createOutputReview(settings);
  assert.equal(review({ ...entry, approvedPinHash: null }, ok), 'unavailable');
  assert.equal(review({ ...entry, tool: 'constructor' }, ok), 'unavailable');
  pin.outputSchema.properties.items.items.type = 'string';
  assert.equal(review(entry, mismatch), 'mismatch');
  assert.equal(review(entry, ok), 'matched');
  const absent = setup(t, null);
  assert.equal(createOutputReview(absent.settings)(absent.entry, ok), 'no-schema');
  assert.deepEqual(absent.warnings, []);
});

test('unsupported output schemas stay unknown even when the affected branch is absent', t => {
  for (const extra of [
    { $schema: 'https://example.invalid/mock' },
    { properties: { other: { $ref: '#/missing' } } },
    { oneOf: [schema] },
  ]) {
    const { settings, entry, warnings } = setup(t, { ...schema, ...extra });
    assert.equal(createOutputReview(settings)(entry, ok), 'unsupported');
    assert.equal(warnings.length, 1);
    assert.doesNotMatch(warnings[0], /example.invalid|#\/missing/);
  }
});

for (const transport of ['stdio', 'http']) {
  test(transport + ' only valid, correlated, non-error results reach the observer', t => {
    const { settings, pin } = setup(t);
    const results = [];
    const evidence = createCallEvidence({ ...settings, transport, approvedPinHash: () => pin.hash,
      onResult(entry, value) { results.push([entry.tool, value]); throw new Error('writer failed'); } });
    const answer = (id, message) => {
      const tracker = evidence.dispatched(call(id));
      return transport === 'http' ? evidence.finish(tracker, message) : evidence.receive(message);
    };
    answer(1, reply(1, { isError: true, ...mismatch }));
    answer(2, { jsonrpc: '2.0', id: 2, error: { code: -32000, message: 'problem' } });
    answer(3, reply(33, ok));
    answer(4, { ...reply(4, ok), method: 'ping' });
    answer(5, { ...reply(5, ok), error: {} });
    answer(6, reply(6, ok));
    evidence.close();
    assert.deepEqual(results, [['lookup', ok]]);
  });
}

test('stdio stops reviewing ambiguous replies after a duplicate request ID', t => {
  const { settings, pin, reviews } = setup(t);
  const e = createCallEvidence({ ...settings, approvedPinHash: () => pin.hash,
    onResult: createOutputReview(settings) });
  e.dispatched(call(1));
  e.dispatched(call(1));
  e.receive(reply(1, ok));
  e.close();
  assert.deepEqual(reviews(), []);
});

async function listen(t, server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections?.();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

for (const transport of ['stdio', 'http']) for (const mode of ['on', 'off', 'vault']) {
  test(transport + ' checks one live reply without a retry or payload in evidence, mode=' + mode,
    { timeout: 10000 }, async t => {
      const reviewOutput = mode !== 'off';
      const placeholder = '{{VAULT:TEST}}';
      const { cwd, pins, reviews, tool } = setup(t, mode === 'vault' ? {
        ...schema, properties: { items: { type: 'array', items: { const: placeholder } } },
      } : schema);
      if (mode === 'vault') saveVault({ TEST: 'private-reply-value' }, cwd);
      savePins(pins, cwd);
      ensureKeys(cwd);
      assert.equal(signPinsFile(cwd), true);
      const opts = { cwd, name: 'lab', config: {}, mode: 'enforce', reviewOutput };
      const requests = [];
      const upstream = msg => {
        requests.push(msg.method);
        return reply(msg.id, msg.method === 'tools/list' ? { tools: [tool] } : mismatch);
      };
      let send;
      if (transport === 'stdio') {
        const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough() } };
        const sent = [], replies = [];
        const proxy = createProxy({ ...opts, streams, writeErr() {}, writeOut: line => replies.push(JSON.parse(line)) });
        t.after(() => proxy.onExit(0));
        streams.server.stdin.on('data', chunk => sent.push(JSON.parse(chunk.toString())));
        send = msg => {
          streams.clientIn.write(JSON.stringify(msg) + '\n');
          streams.server.stdout.write(JSON.stringify(upstream(sent.shift())) + '\n');
          assert.equal(sent.length, 0);
          return replies.shift();
        };
      } else {
        const targetUrl = await listen(t, createServer(async (req, res) => {
          let body = '';
          for await (const chunk of req) body += chunk;
          res.end(JSON.stringify(upstream(JSON.parse(body))));
        }));
        const url = await listen(t, createHttpProxy({ ...opts, targetUrl }).server);
        send = async msg => (await fetch(url, { method: 'POST', headers: { connection: 'close' },
          body: JSON.stringify(msg) })).json();
      }
      assert.ok((await send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).result);
      const visible = mode === 'vault' ? { content: [], structuredContent: { items: [placeholder] } } : mismatch;
      assert.deepEqual(await send(call(2)), reply(2, visible));
      assert.deepEqual(requests, ['tools/list', 'tools/call']);
      const events = readEvents(cwd);
      assert.doesNotMatch(JSON.stringify(events), /private-reply-value|private-input-value/);
      const dispatched = events.filter(e => e.kind === 'call-dispatched');
      assert.equal(dispatched.length, 1);
      assert.equal(events.find(e => e.kind === 'call-outcome').status, 'result-received');
      assert.deepEqual(reviews().map(e => [e.transport, e.callId, e.status]),
        reviewOutput ? [[transport, dispatched[0].callId, mode === 'vault' ? 'matched' : 'mismatch']] : []);
    });
}
