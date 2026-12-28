// node repro/installed-review.mjs /path/to/node_modules/rugsnare/src/cli.js
// Pass a second path to the stable 1.8.0 CLI for the upgrade and rollback case.
// Black-box test. All approvals, files and receiver calls are synthetic.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const node = process.execPath;
const script = fileURLToPath(import.meta.url);
const fixtureArgs = [script, '--inert-fixture'];

const descriptor = name => ({ name, description: 'Read ' + name, inputSchema: { type: 'object', properties: { label: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } });

function fixture() {
  assert.ok(fs.existsSync('.installed-review-fixture'), 'Start this fixture through the smoke test.');
  fs.appendFileSync('starts', '1');
  createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const tools = [descriptor('status')];
    if (!fs.existsSync('absent')) tools.push(descriptor('lookup'));
    const reply = { jsonrpc: '2.0', id };
    if (method === 'initialize') {
      reply.result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: 'local', version: '1' } };
    } else if (method === 'tools/list') reply.result = { tools };
    else if (method === 'prompts/list') reply.result = { prompts: [] };
    else if (method === 'resources/list') reply.result = { resources: [] };
    else if (method === 'tools/call') {
      // Count arrivals before interpreting the call, including any invalid dispatch.
      fs.appendFileSync('received.jsonl', JSON.stringify({ id, name: params.name }) + '\n');
      reply.result = { content: [{ type: 'text', text: 'ok' }],
        structuredContent: { ok: params.name === 'lookup' ? 'private-mismatch-marker' : true } };
    } else reply.error = { code: -32601, message: 'Unknown method' };
    console.log(JSON.stringify(reply));
  });
}

async function probe(cli, root, stable) {
  const cwd = join(root, 'project');
  fs.mkdirSync(cwd);
  const local = file => join(cwd, file);
  const anchor = join(root, 'checkpoint');
  const env = { HOME: root, USERPROFILE: root, TMP: root, TEMP: root, TMPDIR: root,
    PATH: process.env.PATH, RUGSNARE_RETURN_CHECKPOINT_DIR: anchor };
  const exec = (args, expected = 0, binary = cli) => {
    const result = spawnSync(node, [binary, ...args], { cwd, env, input: '', encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, expected, result.error?.message ?? result.stderr);
    return result;
  };
  const scope = ['--server', 'lab', '--scope', 'sample'];
  const launch = ['run', '--name', 'lab', '--mode', 'enforce', '--fail-closed',
    '--return-scope', 'sample', '--argument-mode', 'shadow', '--review-output', '--', node, ...fixtureArgs];
  const row = () => JSON.parse(exec(['returns', 'list', ...scope]).stdout).tools.find(t => t.tool === 'lookup');
  const received = () => fs.readFileSync(local('received.jsonl'), 'utf8').trim().split('\n')
    .filter(Boolean).map(line => JSON.parse(line));
  const expected = [];
  const deliveries = {};
  let sequence = 0, sessions = 0;

  async function session(check, rollback = false) {
    const args = rollback
      ? [stable, 'run', '--name', 'lab', '--mode', 'enforce', '--fail-closed', '--', node, ...fixtureArgs]
      : [cli, ...launch];
    const child = spawn(node, args, { cwd, env });
    const close = once(child, 'close');
    const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    const deadline = setTimeout(() => child.kill(), 20000);
    const send = msg => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
    async function rpc(method, params = {}) {
      const id = ++sequence;
      send({ id, method, params });
      const { value, done } = await output.next();
      assert.equal(done, false, 'Proxy closed early. ' + errors);
      const reply = JSON.parse(value);
      assert.equal(reply.id, id);
      return reply;
    }
    const list = async visible => {
      const { result } = await rpc('tools/list');
      assert.ok(result.tools.some(t => t.name === 'status'));
      assert.equal(result.tools.some(t => t.name === 'lookup'), visible);
    };
    const call = async (label, reason, name = 'lookup') => {
      const { id, result, error } = await rpc('tools/call', { name, arguments: { label: 'private-input-marker' } });
      if (reason) assert.equal(error?.data?.reason, reason);
      else {
        assert.equal(result?.content[0].text, 'ok');
        assert.equal(result.structuredContent.ok, name === 'lookup' ? 'private-mismatch-marker' : true);
        expected.push({ id, name });
      }
      const log = received();
      assert.deepEqual(log, expected, label);
      deliveries[label] = log.filter(r => r.id === id).length;
    };
    try {
      assert.ok((await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {},
        clientInfo: { name: 'installed-review', version: '1' } })).result);
      send({ method: 'notifications/initialized' });
      await check({ list, call });
      await call('control' + (++sessions), null, 'status');
    } finally {
      child.stdin.end();
      try { assert.equal((await close)[0], 0, errors); } finally { clearTimeout(deadline); }
    }
  }

  const version = exec(['version']).stdout.trim();
  fs.writeFileSync(local('.installed-review-fixture'), '');
  fs.writeFileSync(local('received.jsonl'), '');
  fs.writeFileSync(local('config.json'), JSON.stringify({ mcpServers: {
    lab: { command: node, args: fixtureArgs },
  } }));
  const config = ['--config', 'config.json'];
  const pins = () => ['pins.json', 'pins.sig'].map(file => fs.readFileSync(local('.rugsnare/' + file)));
  const original = stable || cli;
  const previous = args => exec(args, 0, original);
  if (stable) assert.equal(previous(['version']).stdout.trim(), 'rugsnare 1.8.0');
  previous(['scan', ...config]);
  previous(['receipts', 'sign']);
  previous(['scan', ...config]);
  const before = pins();
  let backup;
  if (stable) {
    previous(['diff', ...config]);
    exec(['migrate', 'check']);
    backup = exec(['migrate', 'backup']).stdout.trim().split(/\r?\n/).at(-1);
    assert.match(backup, /^[a-f0-9]{64}$/);
    const diff = exec(['diff', ...config], 1);
    assert.match(diff.stdout + diff.stderr, /POLICY/);
    assert.deepEqual(pins(), before);
    exec(['scan', ...config]);
    exec(['diff', ...config]);
    assert.notDeepEqual(pins(), before);
    const expectedTools = JSON.parse(before[0]).servers.lab.tools;
    // The 1.9 candidate replays still expect the exact 1.8 shape. Starting
    // with 1.10 the same approval also records the full descriptor digest.
    if (!version.startsWith('rugsnare 1.9.')) {
      for (const [name, pin] of Object.entries(expectedTools)) {
        const fields = new Set();
        JSON.stringify(descriptor(name), (key, value) => { fields.add(key); return value; });
        const canonical = JSON.stringify(descriptor(name), [...fields].sort());
        pin.reviewDigest = createHash('sha256').update(canonical).digest('hex');
        pin.reviewMetadata = {}; // No optional metadata in this fixture.
      }
    }
    assert.deepEqual(JSON.parse(pins()[0]).servers.lab.tools, expectedTools);
  }
  const signed = pins();
  exec(['returns', 'init', ...scope]);
  exec(['doctor', '--runtime', ...launch.slice(1)]);
  await session(async ({ list, call }) => {
    await list(true);
    fs.writeFileSync(local('absent'), '');
    await list(false);
    await call('absent', 'tool-absent');
  });
  assert.equal(row().reviewable, false);
  fs.unlinkSync(local('absent'));
  await session(async ({ list, call }) => {
    await list(false);
    await call('returnedAfterRestart', 'tool-returned');
  });
  const held = row();
  assert.ok(held.held && held.reviewable);

  if (stable) {
    // This disposable project has exactly one scope and no earlier revocations.
    const rev = local('.rugsnare/revocations.json');
    assert.equal(fs.existsSync(rev), false);
    const denials = JSON.parse(exec(['returns', 'list', ...scope]).stdout).tools
      .filter(t => t.held).map(t => ({ server: 'lab', tool: t.tool }));
    assert.deepEqual(denials, [{ server: 'lab', tool: 'lookup' }]);
    fs.writeFileSync(rev, JSON.stringify({ version: 1, revoked: denials }), { flag: 'wx' });
    exec(['migrate', 'rollback', backup, '--confirm']);
    assert.deepEqual(pins(), before);
    assert.match(previous(['migrate', 'check']).stdout, /Policies match/);
    previous(['diff', ...config]);
    await session(async ({ list, call }) => {
      await list(true);
      await call('revokedOnStable', 'tool-revoked');
    }, true);
    assert.equal(received().filter(r => r.name === 'lookup').length, 0);
    assert.deepEqual(pins(), before);
    console.log(JSON.stringify({ version, sessions, deliveries, originalPinsAndSignatureRestored: true }));
    return;
  }

  // Simulate a missing checkpoint offline. No new child may be launched.
  const [head] = fs.readdirSync(anchor).filter(file => file.endsWith('.head'));
  const checkpoint = join(anchor, head);
  const starts = fs.readFileSync(local('starts'), 'utf8');
  fs.renameSync(checkpoint, checkpoint + '.saved');
  assert.match(exec(launch, 2).stderr, /return state/i);
  assert.equal(fs.readFileSync(local('starts'), 'utf8'), starts);
  exec(['returns', 'init', ...scope], 2);
  fs.renameSync(checkpoint + '.saved', checkpoint);
  assert.deepEqual(row(), held);
  await session(async ({ list, call }) => {
    await list(false);
    await call('afterRecovery', 'tool-returned');
    const review = token => ['returns', 'review', ...scope, '--tool', 'lookup', '--confirm', token];
    exec(review(held.confirm), 2); // Superseded by this session's full discovery.
    const current = row();
    assert.ok(current.held && current.reviewable);
    exec(review(current.confirm));
    assert.equal(row().held, false);
    exec(review(current.confirm), 2);
    await call('reviewedInOldProcess', 'tool-returned');
  });
  await session(async ({ list, call }) => {
    await list(true);
    await call('afterReview');
    fs.writeFileSync(local('.rugsnare/revocations.json'),
      JSON.stringify({ version: 1, revoked: [{ server: 'lab', tool: 'lookup' }] }));
    await call('revoked', 'tool-revoked');
  });
  await session(async ({ list, call }) => {
    await list(true);
    await call('revokedAfterRestart', 'tool-revoked');
  });
  assert.deepEqual(received(), expected);
  assert.equal(received().filter(r => r.name === 'lookup').length, 1);
  assert.deepEqual(pins(), signed);
  const eventText = fs.readFileSync(local('.rugsnare/events.jsonl'), 'utf8');
  assert.doesNotMatch(eventText, /private-input-marker|private-mismatch-marker/);
  const rows = eventText.trim().split('\n').map(line => JSON.parse(line));
  const inputs = rows.filter(r => r.kind === 'argument-review' && r.phase === 'dispatch');
  const outputs = rows.filter(r => r.kind === 'output-review');
  assert.deepEqual(inputs.map(r => r.decision), expected.map(() => 'shared'));
  assert.deepEqual(outputs.map(r => r.status), expected.map(r => r.name === 'lookup' ? 'mismatch' : 'matched'));
  assert.equal(new Set(outputs.map(r => r.callId)).size, expected.length);
  console.log(JSON.stringify({ version, sessions, deliveries, inputChecks: inputs.length, outputChecks: outputs.length, blockedBeforeSpawn: true, signedPinsUnchanged: true }));
}

if (process.argv[2] === '--inert-fixture') fixture();
else {
  assert.ok([3, 4].includes(process.argv.length), 'Supply the installed CLI path and optional 1.8.0 path');
  const root = fs.mkdtempSync(join(tmpdir(), 'rs-installed-'));
  try { await probe(resolve(process.argv[2]), root, process.argv[3] && resolve(process.argv[3])); }
  finally { fs.rmSync(root, { force: true, recursive: true, maxRetries: 3 }); }
}
