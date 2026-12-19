import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { select } from './scope.mjs';
import { proseHash } from '../../product/src/hash.js';
import pkg from '../../product/package.json' with { type: 'json' };
assert.equal(pkg.version, '1.8.0');

function read(path, expected) {
  const bytes = readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, path);
  return JSON.parse(bytes);
}

const before = read(process.argv[2], '39c5741031eb66c49b21d767c57710f6e9308550c5d5702cc8d53591c9f27ef3');
const after = read(process.argv[3], '5e61c05ddfea08f56de4fa3ccd58f85e722062577862ea516be197a16198b3f3');

// Only the server records above are historical. The following bindings, clocks
// and projection of the CLI output are all synthetic.
function fixture(server = 'server-memory', tool = 'create_relations') {
  const s = before[server];
  const t = s.tools.find(row => row.name === tool);
  const binding = {
    subject: 'skill/demo', subjectDigest: 'a'.repeat(64), suite: 'suite-A',
    plan: 'plan-A', model: 'model-A', grader: 'grader-A', config: 'cfg-A',
    capabilities: 'caps-A', credentialScope: 'public', baseline: 'skill/demo@main',
    runId: '20261205T000000Z-0000000a', server, tool,
    locator: s.url ?? s.package, version: s.version, transport: s.transport ?? 'stdio'
  };
  const reviewed = { ...binding, hash: t.hash, prose: proseHash(t) };
  return {
    reviewed, current: binding,
    pointers: { kind: 'runs baseline list', status: 'complete',
      data: { baselines: [{ name: reviewed.baseline, run_id: reviewed.runId }] } },
    before: { servers: before, at: 100, complete: true },
    after: { servers: after, at: 200, complete: true },
    now: 210, maxAge: 10
  };
}

test('two full public snapshots, scoped to each already tracked tool', () => {
  const changes = [];
  let same = 0, versionTriggers = 0;
  assert.equal(Object.keys(before).length, 6);
  for (const [server, s] of Object.entries(before)) {
    for (const t of s.tools) {
      if (s.version !== after[server]?.version) versionTriggers++;
      const state = select(fixture(server, t.name));
      if (state === 'same-observed-digest') same++;
      else changes.push([server, t.name, state]);
    }
  }
  assert.equal(versionTriggers, 0);
  assert.equal(same, 45);
  assert.deepEqual(changes.sort(), [
    ['context7-hosted', 'query-docs', 'recheck'],
    ['context7-hosted', 'resolve-library-id', 'recheck']
  ]);
});

for (const key of Object.keys(fixture().current)) {
  test('changed binding: ' + key, () => {
    const x = fixture();
    x.current[key] += '-other';
    assert.equal(select(x), 'unknown');
  });
}
for (const [label, mutate] of Object.entries({
  'missing scope': x => { delete x.current.credentialScope; delete x.reviewed.credentialScope; },
  'wrong baseline digest': x => { x.reviewed.hash = 'f'.repeat(64); },
  'wrong baseline description': x => { x.reviewed.prose = 'f'.repeat(64); },
  'different source on both snapshots': x => {
    for (const obs of [x.before, x.after]) obs.servers['server-memory'].package = 'example';
  },
  'moved pointer': x => { x.pointers.data.baselines[0].run_id = '20261206T000000Z-0000000b'; },
  'wrong document kind': x => { x.pointers.kind = 'runs list'; },
  'partial list': x => { x.pointers.status = 'partial'; },
  'missing pointer': x => { x.pointers.data.baselines = []; },
  'duplicate pointer': x => { x.pointers.data.baselines.push(x.pointers.data.baselines[0]); },
  'outside freshness window': x => { x.now++; },
  'future coverage': x => { x.after.at = x.now + 1; },
  'reversed observations': x => { x.after.at = x.before.at - 1; },
  'incomplete coverage': x => { x.after.complete = false; },
  'missing observation time': x => { delete x.after.at; },
  'missing server': x => { delete x.after.servers['server-memory']; },
  'missing tool': x => { x.after.servers['server-memory'].tools = []; },
  'invalid hash': x => { x.after.servers['server-memory'].tools[0].hash = 'bad'; },
  'duplicate tool': x => { const t = x.after.servers['server-memory'].tools; t.push(t[0]); },
  'different package': x => { x.after.servers['server-memory'].package = 'example'; },
  'different version': x => { x.after.servers['server-memory'].version = '0.0.0'; }
})) {
  test(label, () => {
    const x = structuredClone(fixture());
    mutate(x);
    assert.equal(select(x), 'unknown');
  });
}
test('different HTTP endpoint', () => {
  const x = structuredClone(fixture('context7-hosted', 'query-docs'));
  x.after.servers[x.current.server].url = 'https://example.invalid/mcp';
  assert.equal(select(x), 'unknown');
});
test('reordering has no effect, a description-only edit requests a recheck', () => {
  const x = structuredClone(fixture());
  const tools = x.after.servers[x.current.server].tools;
  tools.reverse();
  assert.equal(select(x), 'same-observed-digest');
  tools.find(t => t.name === x.current.tool).description += ' Test.';
  assert.equal(select(x), 'recheck');
});
