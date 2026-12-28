import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createCallEvidence } from '../src/call-evidence.js';
import { createProxy } from '../src/proxy.js';
import { readEvents } from '../src/events.js';
import { toolHash } from '../src/hash.js';
import { loadPins, ensureServer, savePins, pinTool } from '../src/pins.js';
import { ensureKeys, signPinsFile } from '../src/receipts.js';
import { spawnServer } from '../src/spawn-server.js';
import { approveTarget } from '../src/targets.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const tool = { name: 'mark', description: 'Mark item', inputSchema: {
  type: 'object', properties: { project: { type: 'string' } },
} };
const call = id => ({ jsonrpc: '2.0', id, method: 'tools/call',
  params: { name: tool.name, arguments: { project: 'PRIVATE_TARGET' } } });
const line = msg => JSON.stringify(msg) + '\n';
const fixture = `
  const { appendFileSync } = require('node:fs');
  const input = require('node:readline').createInterface({ input: process.stdin });
  input.on('line', raw => {
    const { id, method } = JSON.parse(raw);
    if (method !== 'tools/call') return;
    appendFileSync('effects', '1');
    switch (process.argv[2]) {
      case 'signal': process.kill(process.pid, 'SIGTERM'); break;
      case 'error': process.exit(7); break;
      case 'clean': process.exit(0); break;
      case 'mixed':
        if (id === 1) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [] } }));
        if (id === 2) console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'Declined' } }));
        break;
    }
  });
`;

function setup(t, scenario, single = false) {
  const cwd = fs.mkdtempSync(join(tmpdir(), 'rs-stdio-loss-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  fs.writeFileSync(join(cwd, 'server.cjs'), fixture);
  const args = ['server.cjs', scenario];
  const pins = loadPins(cwd);
  pinTool(ensureServer(pins, 'svc', { command: process.execPath, args }), tool, toolHash(tool));
  savePins(pins, cwd);
  const flags = [cli, 'run', '--name', 'svc', '--mode', 'enforce'];
  if (single) {
    ensureKeys(cwd);
    signPinsFile(cwd);
    approveTarget({ cwd, server: 'svc', tool: tool.name, argument: 'project', target: 'PRIVATE_TARGET', once: true });
    flags.push('--target-mode', 'enforce');
  }
  flags.push('--', process.execPath, ...args);
  // This integration test starts two Node processes and uses signed local
  // state. Shared CI runners can stall under parallel filesystem load.
  // Keep a finite watchdog, but do not confuse slow scheduling with failure
  // of the disconnect assertions. Capture enough context if it really hangs.
  const run = input => {
    const started = Date.now();
    const result = spawnSync(process.execPath, flags, {
      cwd, encoding: 'utf8', input, timeout: 30000, killSignal: 'SIGKILL',
    });
    if (result.error) {
      const elapsed = Date.now() - started;
      const effects = join(cwd, 'effects');
      const writes = fs.existsSync(effects) ? fs.statSync(effects).size : 0;
      assert.fail(`STDIO test subprocess failed: ${result.error.code || result.error.message}; ` +
        `elapsed=${elapsed}ms, status=${result.status}, signal=${result.signal}, ` +
        `fixture writes=${writes}, complete replies=${(result.stdout || '').split('\n').length - 1}`);
    }
    return result;
  };
  return { cwd, flags, run };
}

function checkLoss(reply, id) {
  assert.equal(reply.id, id);
  assert.equal(reply.jsonrpc, '2.0');
  assert.equal(reply.error.data.reason, 'upstream-unknown');
  assert.equal(reply.error.data.outcome, 'unknown');
  assert.match(reply.error.message, /may have run.*before retrying/);
}

for (const scenario of ['clean', 'error', 'signal']) {
  test('stdio ' + scenario + ' disconnect reports the lost call once and never refunds --once', t => {
    const { cwd, run } = setup(t, scenario, true);
    const first = run(line(call('request-id')));
    assert.ifError(first.error);
    assert.equal(first.status, scenario === 'error' ? 7 : 1, first.stderr);
    checkLoss(JSON.parse(first.stdout), 'request-id');
    assert.match(first.stderr, /upstream-unknown.*may have run/);
    const next = run(line(call('different-id')));
    assert.ifError(next.error);
    assert.equal(JSON.parse(next.stdout).error.data.reason, 'target-consumed');
    assert.equal(fs.readFileSync(join(cwd, 'effects'), 'utf8'), '1');
    const events = readEvents(cwd);
    const outcomes = events.filter(e => e.kind === 'call-outcome');
    assert.deepEqual(outcomes.map(e => e.status), ['unknown-session-ended']);
    assert.equal(outcomes[0].callId, events.find(e => e.kind === 'call-dispatched').callId);
    assert.doesNotMatch(first.stdout + first.stderr + next.stdout + next.stderr + JSON.stringify(events), /PRIVATE_TARGET/);
  });
}

test('stdio responds on loss even if the client keeps stdin open', async t => {
  const { cwd, flags } = setup(t, 'clean');
  const child = spawn(process.execPath, flags, { cwd });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
  t.after(() => clearTimeout(timer));
  const finished = new Promise((resolve, reject) => {
    child.once('close', resolve);
    child.once('error', reject);
  });
  child.stdin.write(line(call(0)));
  assert.equal(await finished, 1, stderr);
  checkLoss(JSON.parse(stdout), 0);
});

test('stdio drains a burst of final errors without duplicating valid results or RPC errors', async t => {
  const { cwd, flags } = setup(t, 'mixed');
  // Drain both pipes while feeding the full burst.
  const child = spawn(process.execPath, flags, { cwd });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  // Allow for 256 synchronous fixture writes plus proxy events while other
  // suites share the filesystem. This watchdog only bounds the test process.
  const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
  t.after(() => clearTimeout(timer));
  const finished = new Promise((resolve, reject) => {
    child.once('close', resolve);
    child.once('error', reject);
    child.stdin.once('error', reject);
  });
  child.stdin.end(Array.from({ length: 256 }, (_, i) => line(call(i + 1))).join(''));
  const status = await finished;
  const effects = join(cwd, 'effects');
  const writes = fs.existsSync(effects) ? fs.statSync(effects).size : 0;
  if (status === null) {
    const sent = readEvents(cwd).filter(e => e.kind === 'call-dispatched').length;
    assert.fail(`Burst interrupted by ${child.signalCode}. stdin finished=${child.stdin.writableFinished}, ` +
      `dispatched=${sent}, fixture writes=${writes}, complete replies=${stdout.split('\n').length - 1}`);
  }
  assert.equal(status, 1, stderr);
  assert.equal(writes, 256);
  const rows = stdout.trim().split('\n').map(s => JSON.parse(s));
  assert.equal(rows.length, 256);
  assert.deepEqual(rows[0], { jsonrpc: '2.0', id: 1, result: { content: [] } });
  assert.equal(rows[1].error.code, -32000);
  rows.slice(2).forEach((row, i) => checkLoss(row, i + 3));
  assert.equal(stderr.match(/upstream-unknown/g)?.length, 1);
});

test('stdio never answers private refreshes or notifications on close and repeated close is harmless', t => {
  const { cwd } = setup(t, 'clean');
  const streams = { clientIn: new PassThrough(), server: { stdin: new PassThrough(), stdout: new PassThrough() } };
  const writes = [], responses = [];
  streams.server.stdin.on('data', chunk => writes.push(JSON.parse(chunk.toString())));
  const proxy = createProxy({ name: 'svc', cwd, mode: 'enforce', config: {}, streams,
    writeErr() {}, writeOut: raw => responses.push(JSON.parse(raw)) });
  streams.clientIn.write(line(call(undefined)));
  streams.clientIn.write(line(call(12)));
  streams.server.stdout.write(line({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }));
  assert.match(writes.at(-1).id, /^rugsnare-refresh-/);
  proxy.onExit(0);
  proxy.onExit(1);
  assert.equal(responses.length, 2);
  assert.equal(responses[0].method, 'notifications/tools/list_changed');
  checkLoss(responses[1], 12);
  assert.doesNotMatch(JSON.stringify(responses), /rugsnare-refresh-/);
  assert.equal(readEvents(cwd).filter(e => e.kind === 'server-exit').length, 1);
});

test('ambiguous and malformed replies cannot produce a second response at disconnect', t => {
  const { cwd } = setup(t, 'clean');
  let warnings = 0;
  const tracker = () => createCallEvidence({ cwd, server: 'svc', transport: 'stdio', approvedPinHash: () => null,
    onCorrelationLost() { warnings++; } });
  const reused = tracker();
  reused.dispatched(call(7));
  reused.dispatched(call(7));
  assert.deepEqual(reused.close(), []);
  const bounded = tracker();
  for (let id = 0; id < 4095; id++) bounded.dispatched({ id, method: 'tools/list' });
  bounded.dispatched(call(4095));
  bounded.dispatched(call(4096));
  bounded.dispatched(call(4097));
  assert.deepEqual(bounded.close(), []);
  assert.equal(warnings, 2);
  const malformed = tracker();
  malformed.dispatched(call(1));
  malformed.receive({ id: 1, error: 'malformed' });
  assert.deepEqual(malformed.close(), []);
});

test('stdio launch streams output and keeps command arguments literal', async t => {
  let bytes = 0, errors = '';
  const token = 'an argument with spaces && *';
  const options = { command: process.execPath, args: ['-e',
    "process.stdout.write('a'.repeat(2 * 1024 * 1024)); process.stderr.write(process.argv[1])", token],
    onStdout(chunk) { bytes += chunk.length; }, onStderr(chunk) { errors += chunk; }, onExit() {} };
  assert.throws(() => spawnServer({ ...options, args: [null] }), /array of strings/);
  const child = spawnServer(options);
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
  t.after(() => clearTimeout(timer));
  const code = await new Promise((resolve, reject) => {
    child.once('close', resolve);
    child.once('error', reject);
  });
  assert.equal(code, 0);
  assert.equal(bytes, 2 * 1024 * 1024);
  assert.equal(errors, token);
});
