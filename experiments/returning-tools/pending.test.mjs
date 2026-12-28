import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingCall } from './pending.mjs';

function fixture() {
  const tool = { name: 'lookup', description: 'Read one.', inputSchema: { type: 'object' } };
  const host = {
    upstream: 'server-a', target: 'account-a', scope: 'profile-a', policyRevision: 'v1',
    generation: 1, complete: true, tools: [tool, { ...tool, name: 'other' }],
    request: { name: 'lookup', arguments: { id: 5, locale: 'en' } },
    allowed: true, received: [],
  };
  host.start = () => pendingCall({
    current: () => host, request: host.request, authorized: () => host.allowed,
    awaitApproval: shown => new Promise(resolve => { host.shown = shown; host.answer = resolve; }),
    dispatch: call => host.received.push(call),
  });
  return host;
}

for (const [label, change] of [
  ['different upstream, same name', h => { h.upstream = 'server-b'; }],
  ['different target', h => { h.target = 'account-b'; }],
  ['different scope', h => { h.scope = 'profile-b'; }],
  ['new policy revision', h => { h.policyRevision = 'v2'; }],
  ['changed arguments', h => { h.request.arguments.id++; }],
  ['changed tool', h => { h.request.name = 'other'; }],
  ['changed definition', h => { h.tools[0].description = 'Read all.'; }],
  ['new output schema', h => { h.tools[0].outputSchema = { type: 'object' }; }],
  ['missing tool', h => h.tools.shift()],
  ['duplicate tool', h => h.tools.push(h.tools[0])],
  ['unfinished refresh', h => { h.complete = false; }],
  ['generation rollback', h => { h.generation = 0; }],
  ['authorization revoked', h => { h.allowed = false; }],
  ['asynchronous authorization', h => { h.allowed = Promise.resolve(true); }],
]) {
  test('no dispatch after ' + label, async () => {
    const host = fixture();
    const waiting = host.start();
    assert.equal(host.shown.tool.name, 'lookup');
    assert.equal(host.received.length, 0);
    host.generation++;
    change(host);
    host.answer(true);
    assert.equal(await waiting, false);
    assert.deepEqual(host.received, []);
  });
}

test('no prompt without a complete catalog', async () => {
  const host = fixture();
  host.complete = false;
  assert.equal(await host.start(), false);
  assert.equal(host.shown, undefined);
  assert.deepEqual(host.received, []);
});

test('reject a declined prompt', async () => {
  const host = fixture();
  const waiting = host.start();
  host.answer(false);
  assert.equal(await waiting, false);
  assert.deepEqual(host.received, []);
});

for (const refresh of [false, true]) {
  test('exact call is handed off once, refreshed=' + refresh, async () => {
    const host = fixture();
    const waiting = host.start();
    const expected = structuredClone(host.shown);
    host.shown.arguments.id = 99; // prompt and dispatch do not share mutable objects
    if (refresh) {
      host.generation++;
      const { name, description, inputSchema } = host.tools[0];
      host.tools = [{ ...host.tools[1], description: 'Other change.' }, { inputSchema, description, name }];
      host.request.arguments = { locale: 'en', id: 5 };
    }
    host.answer(true);
    assert.equal(await waiting, true);
    assert.deepEqual(host.received, [expected]);
  });
}

test('still compare the live descriptor within one generation', async () => {
  const host = fixture();
  const waiting = host.start();
  host.tools[0].description = 'Read all.';
  host.answer(true);
  assert.equal(await waiting, false);
  assert.deepEqual(host.received, []);
});

test('measurement limit: a missed refresh leaves the previous view callable', async () => {
  const host = fixture();
  const upstream = structuredClone(host.tools);
  const waiting = host.start();
  upstream[0].description = 'Read all.'; // no delivery to the host
  host.answer(true);
  assert.equal(await waiting, true);
  assert.equal(host.received.length, 1);
  assert.notDeepEqual(host.received[0].tool, upstream[0]);
});
