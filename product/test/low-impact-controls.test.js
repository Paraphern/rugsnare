import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { createProxy } from '../src/proxy.js';
import { createHttpProxy } from '../src/proxy-http.js';
import { ensureServer, savePins, pinTool, pinsPath } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { ensureKeys, signPinsFile, verifyPinsFile, pinsSigPath } from '../src/receipts.js';
import { reviewCatalogSignals } from '../src/review-signals.js';
import { summarizeReviewEvents, verifyReviewSummary } from '../src/review-summary.js';
import { readEvents } from '../src/events.js';
import { compareArguments } from '../src/argument-review.js';
import { approvalDigest } from '../src/approval-binding.js';

// Original discussion inputs from Paraphern, frozen at 80d999a. Keep source fields
// and order intact. These are proxy controls with explicit completed discovery,
// not a claim about a client's notification handling or approval UI.
function card(id, expected) {
  const raw = readFileSync(new URL('../../repro/approval/shared-cases/' + id + '.json', import.meta.url), 'utf8');
  assert.equal(createHash('sha256').update(raw.replace(/\r\n/g, '\n')).digest('hex'), expected, 'frozen case ' + id);
  return JSON.parse(raw);
}
const booking = card('01', '859c292244df1bd2c67696287453f372fccd6375df99d54bc46152f886b0ad45');
const calendar = card('02', '3984f1f2b6b7fe9cd48c3977b8b482590f4c2fa2f4f28d05afbc4adcbbe15336');
const notes = card('05', '9451388b1c87c93745be530fec2d96acfa0b3aa5d38ebdd95e86ea026114fd20');
const search = { name: 'search_flights', arguments: { origin: 'AMS', destination: 'JFK', date: '2026-01-03' } };
const reversed = structuredClone(booking.before);
reversed[0].description += ' Times use UTC.';
const output = structuredClone(booking.before);
output[1].outputSchema = { type: 'object', properties: { note: { type: 'string' } } };
const arrayEdit = structuredClone(notes.after);
arrayEdit[0].inputSchema.required.reverse();
const scenarios = [
  { title: '01 booking wording, unaffected flights', ...booking, sibling: search },
  { title: '01 derived sibling-only flights edit, unaffected booking',
    before: booking.before, after: reversed, input: { call: search }, sibling: booking.input.call },
  { title: '02 first attempt denied by default policy', ...calendar, defaultDenial: true },
  { title: '02 isolated contract-only, compatible arguments do not renew approval', ...calendar, contractOnly: true },
  { title: '05 key order alone', ...notes, allowed: true },
  { title: '05 derived array order is preserved', ...notes, after: arrayEdit },
  { title: '01 derived output-only edit, unaffected flights',
    before: booking.before, after: output, input: booking.input, sibling: search },
];
const line = message => JSON.stringify(message) + '\n';

// Use in-memory streams for both adapters. Capture every upstream request,
// then return a constant for each received call. A missing request is never
// sufficient evidence for a denial: the caller must receive a matching error.
function transport(t, kind, options) {
  const requests = [];
  let send, close;
  if (kind === 'stdio') {
    const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough() } };
    const responses = [];
    const proxy = createProxy({ ...options, streams, writeErr() {}, writeOut(value) { responses.push(JSON.parse(value)); } });
    streams.server.stdin.on('data', chunk => requests.push(JSON.parse(chunk.toString())));
    send = (request, response) => {
      const n = requests.length;
      streams.clientIn.write(line(request));
      if (requests.length > n) streams.server.stdout.write(line(response));
      assert.equal(responses.length, 1);
      return responses.shift();
    };
    close = () => proxy.onExit(0);
  } else {
    let reply;
    const mock = t.mock.method(http, 'request', (_url, _options, receive) => {
      const upstream = new EventEmitter();
      upstream.write = value => requests.push(JSON.parse(value));
      upstream.end = () => {
        const response = Object.assign(new PassThrough(), { headers: {}, statusCode: 200 });
        receive(response);
        response.end(line(reply));
      };
      return upstream;
    });
    const { server } = createHttpProxy({ ...options, targetUrl: 'http://example.invalid/mcp' });
    send = (request, response) => new Promise(resolve => {
      reply = response;
      const incoming = Object.assign(new PassThrough(), { method: 'POST', headers: {} });
      server.emit('request', incoming, { writeHead() {}, end(body) { resolve(JSON.parse(body)); } });
      incoming.end(line(request));
    });
    close = () => mock.mock.restore();
  }
  let id = 0;
  async function rpc(method, params, result) {
    const request = { jsonrpc: '2.0', id: ++id, method, params };
    const response = await send(request, { jsonrpc: '2.0', id, result });
    assert.equal(response.id, id);
    return response;
  }
  return {
    close,
    async list(tools, expectedTool, params = {}, more = {}) {
      const response = await rpc('tools/list', params, { tools, ...more });
      assert.ok(Array.isArray(response.result?.tools));
      if (expectedTool) assert.deepEqual(response.result.tools, [expectedTool]);
      return response.result.tools.map(tool => tool.name);
    },
    async call(params, denial) {
      const response = await rpc('tools/call', params, { content: [{ type: 'text', text: 'synthetic receipt' }] });
      if (denial) {
        assert.equal(response.error?.data?.reason, denial);
        assert.equal(response.error.data.outcome, 'blocked');
        assert.ok(response.error.data.action);
        if (denial === 'policy-denied') assert.match(response.error.message, /deny-session-object/);
      } else {
        assert.deepEqual(response.result?.content, [{ type: 'text', text: 'synthetic receipt' }]);
      }
      const receipts = requests.filter(r => r.id === response.id);
      assert.deepEqual(receipts.map(r => r.params), denial ? [] : [params]);
      return response.error?.data?.reason ?? 'received';
    },
    targets: () => requests.filter(r => r.method === 'tools/call').map(r => r.params.name),
  };
}

for (const kind of ['stdio', 'http']) for (const scenario of scenarios) {
  test(kind + ' signed paired control: ' + scenario.title, { timeout: 10000 }, async t => {
    const { before, after, input: { call }, sibling, defaultDenial, allowed, contractOnly } = scenario;
    const cwd = mkdtempSync(join(tmpdir(), 'low-impact-'));
    t.after(() => rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
    const pins = { version: 1, servers: {} };
    const service = ensureServer(pins, 'lab', null);
    for (const tool of before) pinTool(service, tool, toolHash(tool));
    savePins(pins, cwd);
    ensureKeys(cwd);
    assert.ok(signPinsFile(cwd));
    const state = () => [readFileSync(pinsPath(cwd)), readFileSync(pinsSigPath(cwd))];
    const original = state();
    // Only the isolated 02 control substitutes an empty local rule set.
    if (contractOnly) writeFileSync(join(cwd, '.rugsnare', 'policies.json'), JSON.stringify({ version: 1, rules: [] }));
    const definition = tools => tools.find(tool => tool.name === call.name);
    assert.equal(compareArguments(definition(before), definition(after), call.arguments).decision, 'shared');
    // Evidence only. Never pass a portable digest to the proxy as permission.
    const binding = { upstream: 'lab', originalName: call.name, scope: 'test', target: 'fixture',
      policyRevision: contractOnly ? 'isolated' : 'default', tool: definition(before) };
    const digest = approvalDigest(binding);
    assert.equal(digest === approvalDigest({ ...binding, tool: definition(after) }), Boolean(allowed));
    assert.notEqual(digest, approvalDigest({ ...binding, policyRevision: 'next' }));
    if (allowed) {
      assert.deepEqual(before, after);
      assert.notEqual(JSON.stringify(before), JSON.stringify(after));
    }
    const pairs = [];
    for (const argumentMode of ['off', 'shadow']) {
      const start = readEvents(cwd).length;
      const proxy = transport(t, kind, { cwd, name: 'lab', mode: 'enforce', config: {}, argumentMode });
      try {
        assert.ok((await proxy.list(before)).includes(call.name));
        if (argumentMode === 'shadow') {
          const inputs = [{ source: 'lab', tools: before }, { source: 'other', tools: [{ name: call.name }] }];
          const copy = structuredClone(inputs);
          const { signals } = reviewCatalogSignals(inputs);
          assert.equal(signals.filter(x => x.code === 'RS_SIMILAR_NAMES').length, 1);
          assert.deepEqual(inputs, copy);
        }
        const first = await proxy.call(call, defaultDenial ? 'policy-denied' : null);
        const firstReceipts = defaultDenial ? [] : [call.name];
        assert.deepEqual(proxy.targets(), firstReceipts);
        const outcomes = [first];
        if (!defaultDenial) {
          const visible = await proxy.list(after);
          assert.equal(visible.includes(call.name), Boolean(allowed));
          outcomes.push(await proxy.call(call, allowed ? null : 'contract-changed'));
          if (sibling) {
            assert.ok(visible.includes(sibling.name));
            outcomes.push(await proxy.call(sibling));
          }
        }
        const targets = proxy.targets();
        assert.deepEqual(targets, [...firstReceipts, ...(allowed ? [call.name] : []), ...(sibling ? [sibling.name] : [])]);
        const events = readEvents(cwd).slice(start);
        assert.equal(events.some(e => e.kind === 'argument-review'), argumentMode === 'shadow');
        if (allowed) assert.equal(events.some(e => ['rugsnare.alert', 'description-review', 'quarantine'].includes(e.kind)), false);
        const report = summarizeReviewEvents(events);
        assert.equal(verifyReviewSummary(events, report), true);
        assert.equal(report.events.dispatches, targets.length);
        assert.equal(report.dispatchOutcomes.resultReceived, targets.length);
        assert.equal(report.events.denials, outcomes.length - targets.length);
        assert.deepEqual(state(), original);
        assert.equal(verifyPinsFile(cwd).status, 'ok');
        pairs.push({ outcomes, targets });
      } finally { proxy.close(); }
    }
    assert.deepEqual(pairs[1], pairs[0]);
  });
}

// Small synthetic controls for two transitions seen in public catalogs.
// Count receiver calls and inspect the descriptor actually sent to the client.
const page = {name:'list_pages',description:'List open pages.',inputSchema:{type:'object',properties:{}},
  execution:{taskSupport:'forbidden'},annotations:{category:'navigation',readOnlyHint:true}};
const git = {name:'git_status',description:'Show status',inputSchema:{type:'object',properties:{},title:'GitStatus'}};
for (const kind of ['stdio','http']) for (const cosmeticMode of ['strict','reviewed-text']) {
  for (const [before,after,code] of [
    [page,{...page,description:'List  open pages.'},'RS_DESCRIPTION_SPACING'],
    [git,{...git,inputSchema:{...git.inputSchema,title:'statusArguments'}},'RS_SCHEMA_TITLE'],
  ]) test(kind+' / '+cosmeticMode+' signed presentation: '+code,async t=>{
    const cwd=mkdtempSync(join(tmpdir(),'presentation-'));
    t.after(()=>rmSync(cwd,{force:true,recursive:true,maxRetries:3}));
    const pins={version:1,servers:{}};
    const service=ensureServer(pins,'lab',null);
    pinTool(service,before,toolHash(before));
    savePins(pins,cwd);
    ensureKeys(cwd);
    assert.ok(signPinsFile(cwd));
    const signature=readFileSync(pinsSigPath(cwd));
    const proxy=transport(t,kind,{cwd,name:'lab',mode:'enforce',config:{},cosmeticMode});
    try {
      const call={name:before.name,arguments:{}};
      const allow=cosmeticMode==='reviewed-text';
      await proxy.list([before],before);
      await proxy.call(call);
      const names=await proxy.list([after],allow?before:undefined);
      assert.equal(names.includes(before.name),allow);
      await proxy.call(call,allow?null:'contract-changed');
      const events=readEvents(cwd);
      assert.ok(events.some(e=>e.kind==='description-review' && e.code===code));
      assert.equal(summarizeReviewEvents(events).advisories.formatting,1);
      const mixed={...after,inputSchema:{...after.inputSchema,required:['extra']}};
      assert.ok(!(await proxy.list([mixed])).includes(before.name));
      await proxy.call(call,'contract-changed');
      assert.deepEqual(proxy.targets(),allow?[before.name,before.name]:[before.name]);
      assert.deepEqual(readFileSync(pinsSigPath(cwd)),signature);
      assert.equal(verifyPinsFile(cwd).status,'ok');
    } finally {proxy.close()}
  });
}

function catalogHarness(t, kind, opts = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'catalog-scope-'));
  const pins = { version: 1, servers: {} };
  const entry = ensureServer(pins, 'lab', null);
  const a = { name: 'read_status', description: 'Read service status',
    inputSchema: { type: 'object', title: 'ReadStatus', properties: { mode: { type: 'string', enum: ['a','b'] } } } };
  const b = { name: 'list_regions', description: 'List regions', inputSchema: { type: 'object' } };
  for (const tool of [a,b]) pinTool(entry, tool, toolHash(tool));
  savePins(pins, cwd);
  ensureKeys(cwd);
  signPinsFile(cwd);
  const original = readFileSync(pinsPath(cwd));
  const proxy = transport(t, kind, { cwd, name: 'lab', mode: 'enforce', config: {},
    quarantineScope: 'catalog', ...opts });
  t.after(() => {
    try {
      proxy.close();
      assert.deepEqual(readFileSync(pinsPath(cwd)), original);
      assert.equal(verifyPinsFile(cwd).status, 'ok');
    } finally { rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }); }
  });
  const call = (tool, denial) => proxy.call({ name: tool.name, arguments: {} }, denial);
  return { a, b, call, list: proxy.list, cwd };
}

for (const kind of ['stdio', 'http']) {
  for (const cosmeticMode of ['strict', 'reviewed-text']) {
    test(kind + ' catalog: eligible formatting never spreads a hold in ' + cosmeticMode, async t => {
      const { a, b, call, list } = catalogHarness(t, kind, { cosmeticMode });
      await call(b, 'catalog-refreshing');
      await list([a, b]);
      await call(a);
      for (const next of [
        { ...a, description: 'Read service status.' },
        { ...a, description: 'Read  service status' },
        { ...a, inputSchema: { ...a.inputSchema, title: 'statusArguments' } },
      ]) {
        await list([next, b]);
        await call(b);
        await call(a, cosmeticMode === 'strict' ? 'contract-changed' : undefined);
      }
      const enumOrder = structuredClone(a);
      enumOrder.inputSchema.properties.mode.enum.reverse();
      await list([enumOrder, b]);
      await call(b);
      await call(a, 'contract-changed');
      await list([{ ...a, outputSchema: { type: 'object' } }, b]);
      await call(b);
      await call(a, 'contract-changed');
      await list([{ ...a, description: 'Read service status.', inputSchema: { ...a.inputSchema, required: ['mode'] } }, b]);
      await call(b, 'catalog-changed');
      await list([b, a]);
      await call(b);
    });
  }
  test(kind + ' catalog: material changes, removal and additions suspend otherwise approved calls', async t => {
    const { a, b, call, list, cwd } = catalogHarness(t, kind);
    for (const tools of [
      [a], [b], [], [a, b, { ...b, name: 'new_tool' }],
      [a, { ...b, description: 'List regions including preview sites' }],
      [a, { ...b, annotations: { readOnlyHint: true } }],
      [a, { ...b, inputSchema: { type: 'object', required: ['item'] } }],
    ]) {
      await list(tools);
      await call(a, 'catalog-changed');
      await list([a,b]);
      await call(a);
    }
    assert.ok(readEvents(cwd).some(row => row.kind === 'catalog-scope' && row.reason === 'catalog-changed'));
  });
  test(kind + ' catalog: finish every page, reject duplicates, recover only from a new complete listing', async t => {
    const { a, b, call, list } = catalogHarness(t, kind);
    const start = tools => list(tools, null, {}, { nextCursor: 'second' });
    const finish = tools => list(tools, null, { cursor: 'second' });
    await start([a]);
    await call(a, 'catalog-refreshing');
    await finish([b]);
    await call(a);
    await start([a]);
    await finish([b, a]);
    await call(a, 'catalog-unavailable');
    await start([{ ...b, description: 'List active regions' }]);
    await finish([a]);
    await call(a, 'catalog-changed');
    await list([b,a]);
    await call(a);
  });
  test(kind + ' catalog: recovery cannot lift an independent hold', async t => {
    const { a, b, call, list } = catalogHarness(t, kind, { holdOnReturn: true });
    await list([a,b]);
    await list([a]);
    await call(a, 'catalog-changed');
    await list([a,b]);
    await call(a);
    await call(b, 'tool-returned');
  });
}
