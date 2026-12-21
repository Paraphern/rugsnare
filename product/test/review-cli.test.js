import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { toolHash } from '../src/hash.js';
import { savePins, ensureServer, pinTool } from '../src/pins.js';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../src/receipts.js';
import { readEvents } from '../src/events.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const tool = values => ({ name: 'lookup', description: 'Read one item: "sample".',
  inputSchema: { type: 'object', properties: { key: { type: 'string', enum: values } },
    required: ['key'], additionalProperties: false }, outputSchema: { type: 'object' } });
const before = tool(['one']), after = tool(['one', 'two']);
const header = ['--name', 'lab', '--mode', 'enforce'];
const server = ['--', process.execPath, 'server.cjs'];
const url = ['--url', 'http://127.0.0.1:1/mcp'];
const scope = ['--server', 'lab', '--scope', 'local'];
const persistent = ['--return-scope', 'local'];
const approval = ['arguments', 'approve', '--server', 'lab', '--tool', 'lookup',
  '--before', 'before.json', '--after', 'after.json'];
const verified = ['--argument-mode', 'verified-read'];
const list = { method: 'tools/list', params: {} };

function setup(t, http = false) {
  const cwd = fs.mkdtempSync(join(tmpdir(), 'rs-cli-review-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  const file = name => join(cwd, name);
  const write = (name, data) => fs.writeFileSync(file(name), typeof data === 'string' ? data : JSON.stringify(data));
  const pins = { version: 1, servers: {} };
  const entry = ensureServer(pins, 'lab', http ? { url: url[1] } : { command: server[1], args: server.slice(2) });
  pinTool(entry, before, toolHash(before));
  savePins(pins, cwd);
  ensureKeys(cwd);
  assert.ok(signPinsFile(cwd));
  write('before.json', before);
  write('after.json', after);
  write('server.cjs', `
    const fs = require('node:fs');
    fs.writeFileSync('spawned', '');
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const { id, method } = JSON.parse(line);
      const result = method === 'tools/list' ? { tools: JSON.parse(fs.readFileSync('catalog.json')) }
        : { content: [], structuredContent: {} };
      console.log(JSON.stringify({ jsonrpc:'2.0', id, result }));
    });
  `);
  const run = (args, expected = 0, request) => {
    fs.rmSync(file('spawned'), { force: true });
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 15000,
      input: request ? JSON.stringify({ jsonrpc: '2.0', id: 1, ...request }) + '\n' : '',
      env: { HOME: cwd, USERPROFILE: cwd, PATH: process.env.PATH } });
    assert.equal(result.status, expected, result.error?.message ?? result.stdout + result.stderr);
    assert.doesNotMatch(result.stderr, /PRIVATE_VALUE/);
    if (expected || args[0] === 'doctor') {
      assert.equal(fs.existsSync(file('spawned')), false);
      assert.doesNotMatch(result.stderr, /listening on|HTTP proxy on|proxying "|recording "/);
    }
    return result;
  };
  return { cwd, file, write, run };
}

test('return holds use one CLI scope across separate proxy launches and require explicit review', t => {
  const { cwd, run, write } = setup(t);
  const launch = [...header, ...persistent, ...server];
  const manage = (action, ...args) => JSON.parse(run(['returns', action, ...scope, ...args]).stdout);
  const discover = tools => {
    write('catalog.json', tools);
    return JSON.parse(run(['run', ...launch], 0, list).stdout).result.tools;
  };
  run(['run', ...launch], 2);
  assert.deepEqual(manage('init').tools, []);
  run(['returns', 'init', ...scope], 2);
  assert.deepEqual(discover([before]), [before]);
  assert.deepEqual(discover([]), []);
  assert.ok(!discover([before]).some(t => t.name === 'lookup'));
  const current = manage('list');
  assert.equal(current.tools[0].held, true);
  assert.match(current.tools[0].confirm, /^[0-9a-f]{64}$/);
  assert.match(run(['doctor', '--runtime', ...launch]).stdout, /persistent return holds/);
  assert.deepEqual(manage('list'), current);
  const release = ['--tool', 'lookup', '--confirm', current.tools[0].confirm];
  assert.equal(manage('review', ...release).tools[0].held, false);
  run(['returns', 'review', ...scope, ...release], 2);
  assert.deepEqual(discover([before]), [before]);
  assert.equal(verifyPinsFile(cwd).status, 'ok');
});

test('verified reads use the exact descriptor files, endpoint and operator profile', t => {
  const { run, write, file } = setup(t);
  const profile = ['--access-profile', 'reader'];
  write('.rugsnare/access-profiles.json', { version: 1, profiles: { reader: [{ server: 'lab', tools: ['lookup'] }] } });
  run(approval, 2);
  run([...approval, '--read-only', '--read-only'], 2);
  for (const bad of ['{"data":"PRIVATE_VALUE"', '{"name":"PRIVATE_VALUE",' + JSON.stringify(after).slice(1)]) {
    write('after.json', bad);
    assert.match(run([...approval, '--read-only'], 2).stderr, /descriptor/);
  }
  assert.ok(!fs.existsSync(file('.rugsnare/argument-reviews.json')));
  write('after.json', after);
  assert.equal(JSON.parse(run([...approval, '--read-only', ...profile]).stdout).accessProfile, 'reader');
  run(['run', ...header, ...verified, ...server], 2);
  run(['canary', 'record', ...header, ...verified, ...profile, ...server, 'different'], 2);
  const args = [...header, ...verified, ...profile, '--cosmetic-mode', 'reviewed-text', ...server];
  assert.match(run(['doctor', '--runtime', ...args]).stdout, /argument mode verified-read/);
  write('catalog.json', [after]);
  const result = JSON.parse(run(['run', ...args], 0, list).stdout);
  assert.deepEqual(result.result.tools, [before]);
});

test('shadow and output review keep the original reply and log only one output check', t => {
  const { cwd, run } = setup(t);
  const args = ['--name', 'lab', '--argument-mode', 'shadow', '--review-output', ...server];
  const preview = run(['doctor', '--runtime', ...args]).stdout;
  assert.match(preview, /argument mode shadow/);
  assert.match(preview, /output review enabled/);
  const call = { method: 'tools/call', params: { name: 'lookup', arguments: { key: 'one' } } };
  const { stdout } = run(['canary', 'record', ...args], 0, call);
  assert.deepEqual(JSON.parse(stdout).result, { content: [], structuredContent: {} });
  const events = readEvents(cwd);
  assert.deepEqual(events.filter(e => e.kind === 'output-review').map(e => e.status), ['matched']);
  assert.ok(events.some(e => e.kind === 'argument-review' && e.argumentMode === 'shadow'));
});

test('HTTP launches require a valid scope or verified grant before listening', t => {
  const { run } = setup(t, true);
  for (const opts of [persistent, verified]) {
    const launch = [...header, ...opts, ...url];
    run(['doctor', '--runtime', ...launch], 2);
    run(['run', ...launch], 2);
    run(['canary', 'record', ...launch], 2);
  }
  run(['returns', 'init', ...scope]);
  run(['doctor', '--runtime', ...header, ...persistent, ...url]);
  run([...approval, '--read-only']);
  run(['doctor', '--runtime', ...header, ...verified, ...url]);
  run(['run', ...header, ...persistent, ...verified, ...url], 2);
});

test('ambiguous and malformed launch options stop before changing the client or starting a child', t => {
  const { run, file, write } = setup(t);
  for (const args of [persistent, verified, ['--review-output'], ['--return-scope=PRIVATE_VALUE']]) {
    assert.match(run(['run', ...header, ...server, ...args], 2).stderr, /before --/);
  }
  for (const args of [['--return-scope'], ['--review-output', '--review-output'], ['--argument-mode', 'PRIVATE_VALUE']]) {
    run(['canary', 'record', ...header, ...args, ...server], 2);
  }
  run(['canary', 'replay', '--name', 'lab', '--review-output', ...server], 2);
  write('.mcp.json', { mcpServers: { lab: { command: 'node', args: ['app.js', '--review-output'] } } });
  run(['wrap', 'lab'], 2);
  assert.ok(!fs.existsSync(file('.mcp.json.rugsnare.bak')));
});
