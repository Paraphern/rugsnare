import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { promisify } from 'node:util';
import http from 'node:http';
import readline from 'node:readline';
import { createHash } from 'node:crypto';
import { loadPins, ensureServer, savePins } from '../src/pins.js';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../src/receipts.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const flags = ['--name', 'demo', '--mode', 'enforce', '--guard-instructions', '--guard-tasks'];
const check = ['doctor', '--runtime'];
const command = { command: process.execPath, args: ['local.cjs'] };
const stdio = ['--', command.command, ...command.args];

function workspace(t) {
  const cwd = fs.mkdtempSync(join(tmpdir(), 'rs-cli-guard-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  ensureKeys(cwd);
  return { cwd, env: { HOME: cwd, USERPROFILE: cwd, PATH: process.env.PATH } };
}

function invoke(options, args, expected = 0) {
  const r = spawnSync(process.execPath, [cli, ...args], { ...options, encoding: 'utf8', timeout: 15000 });
  const result = r.stdout + r.stderr;
  assert.equal(r.status, expected, r.error?.message ?? result);
  assert.doesNotMatch(result, /PRIVATE_/);
  return result;
}

test('guard parsing rejects duplicates, misplaced switches and wrong modes before starting a child', t => {
  const opts = workspace(t);
  const marker = join(opts.cwd, 'spawned');
  fs.writeFileSync(join(opts.cwd, 'local.cjs'), "require('node:fs').writeFileSync('spawned','1')");
  for (const prefix of [['run'], ['canary', 'record'], check]) {
    assert.match(invoke(opts, [...prefix, ...flags, '--guard-tasks', ...stdio], 2), /Duplicate option/);
    assert.match(invoke(opts, [...prefix, '--name', 'demo', ...stdio, '--guard-instructions'], 2), /before --/);
    assert.match(invoke(opts, [...prefix, '--name', 'demo', '--guard-tasks', ...stdio], 2), /enforce/);
  }
  assert.match(invoke(opts, ['scan', '--guard-instructions'], 2), /runtime/);
  assert.equal(fs.existsSync(marker), false);
});

test('doctor distinguishes a legacy instructions pin from a changed endpoint and outdated policy', t => {
  const opts = workspace(t), pins = loadPins(opts.cwd);
  const sp = ensureServer(pins, 'demo', command);
  const sign = () => { savePins(pins, opts.cwd); assert.ok(signPinsFile(opts.cwd)); };
  sign();
  assert.match(invoke(opts, [...check, ...flags, ...stdio], 2), /instructions pin.*change inspect/i);
  assert.match(invoke(opts, [...check, ...flags, ...stdio, 'PRIVATE_ARG'], 2), /signed endpoint/i);
  sp.instructionsHash = null;
  sign();
  assert.match(invoke(opts, [...check, ...flags, ...stdio]), /fail-closed/);
  pins.policyVersion = 'rugsnare-0.1.0';
  sign();
  const report = invoke(opts, [...check, ...flags, ...stdio], 2);
  assert.equal(report.match(/\[POLICY\]/g)?.length, 1, report);
});

// One inert server for both transports. Changing one execution field leaves
// the legacy tool hash intact, so only a real guard refresh can catch it.
function answer(msg, state) {
  let result = {};
  if (msg.method === 'initialize') result = { instructions: state.instructions, serverInfo: { name: 'demo' } };
  if (msg.method === 'tools/list') result = { tools: [{ name: 'read', inputSchema: { type: 'object' },
    execution: { taskSupport: state.support } }] };
  if (msg.method === 'tools/call') result = { task: { taskId: 'job', ttl: null } };
  if (msg.method === 'tasks/result') result = { content: [{ type: 'text', text: 'result' }] };
  return { jsonrpc: '2.0', id: msg.id, result };
}

for (const transport of ['stdio', 'http']) {
  test(transport + ' CLI scans and signs, previews locally, then enforces both switches in run and canary record', async t => {
    const opts = workspace(t), state = { instructions: 'Чтение ✓', support: 'optional' };
    const file = join(opts.cwd, 'state.json'), log = join(opts.cwd, 'requests');
    const save = () => fs.writeFileSync(file, JSON.stringify(state));
    const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n');
    save();
    let endpoint = command, args = stdio;
    if (transport === 'stdio') {
      fs.writeFileSync(join(opts.cwd, 'local.cjs'), `
        const fs = require('node:fs');
        const answer = ${answer.toString()};
        require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
          const msg = JSON.parse(line);
          fs.appendFileSync('requests', msg.method + '\\n');
          if (msg.id !== undefined) console.log(JSON.stringify(answer(msg, JSON.parse(fs.readFileSync('state.json')))));
        });
      `);
    } else {
      const upstream = http.createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const msg = JSON.parse(body);
        fs.appendFileSync(log, msg.method + '\n');
        if (msg.id === undefined) { res.writeHead(202); res.end(); return; }
        if (msg.method === 'initialize') res.setHeader('mcp-session-id', 'mock-session');
        res.end(JSON.stringify(answer(msg, state)));
      });
      upstream.listen(0, '127.0.0.1');
      await once(upstream, 'listening');
      t.after(() => new Promise(resolve => { upstream.close(resolve); upstream.closeAllConnections(); }));
      endpoint = { url: 'http://127.0.0.1:' + upstream.address().port + '/mcp' };
      args = ['--url', endpoint.url, '--port', '0'];
    }
    fs.writeFileSync(join(opts.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { demo: endpoint } }));
    await promisify(execFile)(process.execPath, [cli, 'scan', '--config', '.mcp.json'], { ...opts, timeout: 15000 });
    assert.equal(verifyPinsFile(opts.cwd).status, 'ok');
    assert.equal(loadPins(opts.cwd).servers.demo.instructionsHash, createHash('sha256').update(state.instructions).digest('hex'));
    const before = calls();
    const preview = invoke(opts, [...check, ...flags, ...args]);
    assert.match(preview, /server instruction checks enabled/i);
    assert.match(preview, /delayed result contract checks enabled/i);
    assert.deepEqual(calls(), before);
    for (const prefix of [['run'], ['canary', 'record']]) {
      state.instructions = 'Чтение ✓';
      state.support = 'optional';
      save();
      const child = spawn(process.execPath, [cli, ...prefix, ...flags, ...args], opts);
      const closed = once(child, 'close');
      const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
      const output = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      let stderr = '';
      try {
        const ready = new Promise(resolve => child.stderr.on('data', chunk => {
          stderr += chunk;
          if (transport === 'http' ? /http:\/\/127\.0\.0\.1:\d+\/mcp/.test(stderr) : /proxying |recording "/.test(stderr))
            resolve(true);
        }));
        assert.equal(await Promise.race([ready, closed]), true, stderr);
        assert.match(stderr, /server instruction checks enabled/i);
        assert.match(stderr, /delayed result contract checks enabled/i);
        const url = stderr.match(/http:\/\/127\.0\.0\.1:\d+\/mcp/)?.[0];
        let id = 0;
        async function rpc(method, params = {}) {
          const body = JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params });
          if (transport === 'http') return (await fetch(url, { method: 'POST', body })).json();
          child.stdin.write(body + '\n');
          return JSON.parse((await output.next()).value);
        }
        const start = calls().length;
        assert.equal((await rpc('tools/list')).error.data.reason, 'instructions-unverified');
        assert.equal((await rpc('initialize')).result.instructions, state.instructions);
        assert.equal((await rpc('tools/list')).result.tools[0].name, 'read');
        assert.ok((await rpc('tools/call', { name: 'read', task: {} })).result.task);
        assert.ok((await rpc('tasks/result', { taskId: 'job' })).result);
        state.support = 'required';
        save();
        assert.equal((await rpc('tasks/result', { taskId: 'job' })).error.data.reason, 'task-contract-changed');
        state.instructions = 'PRIVATE_CHANGED';
        save();
        const response = await rpc('initialize');
        assert.equal(response.error.data.reason, 'instructions-unverified');
        assert.doesNotMatch(JSON.stringify(response) + stderr, /PRIVATE_CHANGED/);
        assert.deepEqual(calls().slice(start), ['initialize', 'tools/list', 'tools/call',
          'tasks/result', 'tools/list', 'tasks/result', 'tools/list', 'initialize']);
      } finally {
        if (transport === 'stdio') child.stdin.end(); else child.kill();
        await closed;
        clearTimeout(timer);
      }
    }
  });
}
