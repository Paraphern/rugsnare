import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import readline from 'node:readline';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureServer, pinTool, savePins } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { ensureKeys, signPinsFile } from '../src/receipts.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const tool = { name: 'read_data', description: 'Read data.', inputSchema: {
  type: 'object', properties: { project: { type: 'string' }, count: { type: 'integer' } },
} };
const live = { ...tool, description: 'Read data' };
const approve = ['target', 'approve', 'svc', 'read_data', 'project', 'blue-123'];
const modes = ['--mode', 'enforce', '--target-mode', 'enforce', '--cosmetic-mode', 'reviewed-text'];

function setup(t, { signed = true, endpoint = null } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-target-cli-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  const pins = { version: 1, servers: {} };
  pinTool(ensureServer(pins, 'svc', endpoint), tool, toolHash(tool));
  savePins(pins, cwd);
  if (signed) { ensureKeys(cwd); signPinsFile(cwd); }
  return { cwd, env: { HOME: cwd, USERPROFILE: cwd, PATH: process.env.PATH } };
}

function invoke(options, args, expected = 0) {
  const r = spawnSync(process.execPath, [cli, ...args], { ...options, encoding: 'utf8', timeout: 10000 });
  assert.equal(r.status, expected, r.error?.message ?? r.stderr);
  assert.doesNotMatch(r.stderr, /blue-123|hidden-456/);
  if (args[1] !== 'list') assert.doesNotMatch(r.stdout, /blue-123|hidden-456/);
  return r;
}

test('target help explains scope and recovery, proxy help covers both commands', t => {
  const options = setup(t);
  const target = invoke(options, ['target', '--help']).stdout;
  for (const what of [/--once/, /--context/, /signed/, /restart/i, /opaque backend/, /top-level string/]) {
    assert.match(target, what);
  }
  for (const cmd of [['run'], ['canary', 'record']]) {
    const help = invoke(options, [...cmd, '--help']).stdout;
    assert.match(help, /--target-mode off\|observe\|enforce/);
    assert.match(help, /--cosmetic-mode strict\|reviewed-text/);
  }
});

test('target approve validates the selected pin, accepts optional context and replaces a previous grant', t => {
  const options = setup(t);
  const list = () => JSON.parse(invoke(options, ['target', 'list', '--json']).stdout);
  for (const args of [
    [...approve, '--unknown'], [...approve, '--once', '--once'], [...approve, '--context'],
    [...approve, '--context', 'local', '--context', 'other'], [...approve, '--context', '--once'],
    [...approve, '--context', '../hidden-456'], [...approve, '--once=hidden-456'],
    [...approve.slice(0, 4), 'count', 'hidden-456'], [...approve.slice(0, 4), 'missing', 'hidden-456'],
    ['target', 'list', '--once'],
  ]) invoke(options, args, 2);
  assert.deepEqual(list(), []);
  const folder = path.join(options.cwd, '.rugsnare', 'contexts');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'local.json'), JSON.stringify({ version: 1, target: 'blue-123' }));
  assert.match(invoke(options, [...approve, '--context', 'local', '--once']).stdout, /restart/i);
  const grant = { server: 'svc', tool: 'read_data', argument: 'project', target: 'blue-123', context: 'local', once: true, used: false };
  assert.deepEqual(list(), [grant]);
  assert.match(invoke(options, ['target', 'list']).stdout, /blue-123/);
  invoke(options, [...approve.slice(0, -1), 'hidden-456']);
  assert.deepEqual(list(), [{ ...grant, target: 'hidden-456', context: null, once: false }]);
});

test('unsigned pins do not authorize a target or reviewed descriptions', t => {
  const options = setup(t, { signed: false });
  invoke(options, approve, 2);
  for (const flag of [['--target-mode', 'enforce'], ['--cosmetic-mode', 'reviewed-text']]) {
    const { stderr } = invoke(options, ['run', '--name', 'svc', '--mode', 'enforce', ...flag,
      '--url', 'http://127.0.0.1:1/mcp'], 2);
    assert.match(stderr, /sign/i);
    assert.doesNotMatch(stderr, /listening/);
  }
});

for (const cmd of [['run'], ['canary', 'record']]) {
  test(cmd.join(' ') + ' rejects a different signed endpoint before spawn or listen', t => {
    const script = "require('node:fs').writeFileSync('spawned', '')";
    for (const [endpoint, attempt] of [
      [{ command: process.execPath, args: ['-e', script, 'blue-123'] },
        ['--', process.execPath, '-e', script, 'hidden-456']],
      [{ url: 'http://127.0.0.1:1/mcp/blue-123' }, ['--url', 'http://127.0.0.1:1/mcp/hidden-456']],
    ]) {
      const options = setup(t, { endpoint });
      invoke(options, approve);
      const { stderr } = invoke(options, [...cmd, '--name', 'svc', ...modes, ...attempt], 2);
      assert.match(stderr, /endpoint/i);
      assert.match(stderr, /--name/);
      assert.doesNotMatch(stderr, /listening|HTTP proxy on|proxying|recording "/);
      assert.ok(!fs.existsSync(path.join(options.cwd, 'spawned')));
    }
  });

  test(cmd.join(' ') + ' rejects ambiguous and invalid options before starting a server', t => {
    const options = setup(t);
    const marker = path.join(options.cwd, 'spawned');
    for (const [i, args] of [
      ['--target-mode'], ['--cosmetic-mode'], ['--target-mode', 'off', '--target-mode', 'observe'],
      ['--cosmetic-mode', 'strict', '--cosmetic-mode', 'strict'], ['--target-mode', 'hidden-456'],
      ['--cosmetic-mode', 'hidden-456'], ['--target-mode=hidden-456'], ['--cosmetic-modes', 'strict'],
      ['--mode', '--target-mode', 'observe'], ['--target-mode', 'enforce'],
      ['--cosmetic-mode', 'reviewed-text'], [...modes, '--allow-unsigned-pins'],
    ].entries()) {
      const endpoint = i % 2 ? ['--url', 'http://127.0.0.1:1/mcp']
        : ['--', process.execPath, '-e', "require('node:fs').writeFileSync('spawned', '')"];
      const { stderr } = invoke(options, [...cmd, '--name', 'svc', ...args, ...endpoint], 2);
      assert.doesNotMatch(stderr, /listening|HTTP proxy on|proxying|recording "/);
      assert.ok(!fs.existsSync(marker));
    }
  });
}

// Inert upstream. Its only effect is a marker for each actual tools/call.
const fixture = `
  const input = require('node:readline').createInterface({ input: process.stdin });
  input.on('line', line => {
    const msg = JSON.parse(line);
    if (msg.method === 'tools/call') require('node:fs').appendFileSync('calls', '1');
    const result = msg.method === 'tools/list' ? { tools: [${JSON.stringify(live)}] } : {content: []};
    console.log(JSON.stringify({jsonrpc:'2.0', id:msg.id, result}));
  });
`;

async function exercise(options, cmd, transport) {
  const args = [cli, ...cmd, '--name', 'svc', ...modes];
  const marker = path.join(options.cwd, 'calls');
  let upstream;
  if (transport === 'stdio') {
    // Lookalike flags after the separator belong to the child.
    args.push('--', process.execPath, '-e', fixture, '--', '--target-mode', 'off');
  } else {
    upstream = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const msg = JSON.parse(body);
      if (msg.method === 'tools/call') fs.appendFileSync(marker, '1');
      const result = msg.method === 'tools/list' ? { tools: [live] } : { content: [] };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    args.push('--url', 'http://127.0.0.1:' + upstream.address().port + '/mcp', '--port', '0');
  }
  const child = spawn(process.execPath, args, options);
  const closed = once(child, 'close');
  const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
  const output = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let errors = '';
  try {
    const ready = new Promise(resolve => child.stderr.on('data', chunk => {
      errors += chunk;
      if (/proxying .* mode|recording .*Ctrl\+C|HTTP proxy .*listening/.test(errors)) resolve(true);
    }));
    assert.equal(await Promise.race([ready, closed]), true, errors);
    assert.match(errors, /target mode enforce/);
    assert.match(errors, /cosmetic mode reviewed-text/);
    const url = errors.match(/http:\/\/127\.0\.0\.1:\d+\/mcp/)?.[0];
    async function rpc(id, method, params) {
      const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
      if (transport === 'http') {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        return res.json();
      }
      child.stdin.write(body + '\n');
      return JSON.parse((await output.next()).value);
    }
    const catalog = await rpc(1, 'tools/list', {});
    assert.equal(catalog.result.tools.find(t => t.name === tool.name)?.description, tool.description);
    const call = (id, project) => rpc(id, 'tools/call', { name: tool.name, arguments: { project } });
    const denied = await call(2, 'hidden-456');
    assert.ok(denied.error);
    assert.doesNotMatch(JSON.stringify(denied), /blue-123|hidden-456/);
    assert.equal(fs.existsSync(marker), false);
    assert.ok((await call(3, 'blue-123')).result);
    assert.equal(fs.readFileSync(marker, 'utf8'), '1');
    assert.doesNotMatch(errors, /blue-123|hidden-456/);
  } finally {
    child.kill();
    await closed;
    clearTimeout(timer);
    if (upstream) await new Promise(resolve => upstream.close(resolve));
  }
}

for (const cmd of [['run'], ['canary', 'record']]) for (const transport of ['stdio', 'http']) {
  test(cmd.join(' ') + '/' + transport + ' applies both checks to real RPCs', async t => {
    const options = setup(t);
    invoke(options, [...approve, '--once']);
    await exercise(options, cmd, transport);
    const [grant] = JSON.parse(invoke(options, ['target', 'list', '--json']).stdout);
    assert.equal(grant.used, true, 'one-time consumption survives CLI exit');
  });
}

test('stdio explains launch failures without printing command arguments or a stack trace', t => {
  const options = setup(t);
  const { stderr } = invoke(options, ['run', '--name', 'svc', '--', path.join(options.cwd, 'no-such-server'), 'hidden-456'], 2);
  assert.match(stderr, /upstream-start.*PATH.*permissions/);
  assert.doesNotMatch(stderr, /ERR_INVALID_ARG_TYPE|at [^\n]+\.js:/);
});

test('stdio propagates client EOF and drains the last reply', t => {
  const options = setup(t);
  const result = spawnSync(process.execPath, [cli, 'run', '--name', 'svc', '--', process.execPath, '-e', fixture], {
    ...options, encoding: 'utf8', input: '{"jsonrpc":"2.0","id":9,"method":"tools/list"}\n', timeout: 10000,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  assert.equal(JSON.parse(result.stdout).id, 9);
});

test('invalid operator profiles identify the file without printing its contents', t => {
  const options = setup(t);
  const args = ['run', '--name', 'svc', '--mode', 'enforce', '--access-profile', 'reader', '--', process.execPath, '-v'];
  assert.match(invoke(options, args, 2).stderr, /access-profiles.json.*permissions/);
  fs.writeFileSync(path.join(options.cwd, '.rugsnare/access-profiles.json'), 'hidden-456');
  assert.match(invoke(options, args, 2).stderr, /Invalid JSON.*access-profiles.json.*syntax/);
});
