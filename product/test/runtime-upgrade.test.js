import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const marker = "require('node:fs').writeFileSync('spawned', JSON.stringify(process.argv.slice(1)))";
const child = ['--', process.execPath, '-e', marker, '--'];

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rugsnare-upgrade-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  const file = path.join(cwd, '.mcp.json');
  const spawned = path.join(cwd, 'spawned');
  function invoke(args, expected = 0) {
    fs.rmSync(spawned, { force: true });
    const r = spawnSync(process.execPath, [cli, ...args], {
      cwd, env: { HOME: cwd, USERPROFILE: cwd, PATH: process.env.PATH },
      // A loaded runner can take several seconds just to start a Node process.
      // Bound the child, then require its actual exit code and diagnostics.
      encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', input: '',
    });
    assert.equal(r.status, expected, r.error?.message ?? r.stderr);
    assert.doesNotMatch(r.stderr, /hidden-value/);
    if (expected !== 0) {
      assert.equal(fs.existsSync(spawned), false);
      assert.doesNotMatch(r.stderr, /listening on|HTTP proxy on|proxying "|recording "/);
    }
    return r;
  }
  return { file, backup: file + '.rugsnare.bak', invoke, childArgs: () => JSON.parse(fs.readFileSync(spawned)) };
}

for (const cmd of [['run'], ['canary', 'record']]) {
  const launch = [...cmd, '--name', 'svc'];
  test(cmd.join(' ') + ' stops ambiguous protection options before spawning a server', t => {
    const { invoke } = fixture(t);
    for (const tail of [
      ['--mode', 'enforce'], ['--mode=enforce'], ['--fail-closed'], ['--hold-on-return'],
      ['--target-mode', 'enforce'], ['--target-mode=observe'], ['--cosmetic-mode', 'reviewed-text'],
      ['--access-profile', 'hidden-value'], ['--access-token-env=hidden-value'],
      ['--approval-max-age', '10'], ['--allow-unsigned-pins'],
    ]) {
      const { stderr } = invoke([...launch, ...child, ...tail], 2);
      assert.match(stderr, /before --.*--pass-server-options/);
    }
    // In 1.7.3 the last occurrence would enforce, even after the separator.
    invoke([...launch, '--mode', 'observe', ...child, '--mode', 'enforce'], 2);
    assert.match(invoke([...cmd, '--help']).stdout, /1\.7\.3[\s\S]*--pass-server-options/);
  });

  test(cmd.join(' ') + ' requires signed enforce mode for holds before starting either transport', t => {
    const { invoke } = fixture(t);
    for (const endpoint of [child, ['--url', 'https://example.invalid/mcp']]) {
      for (const flags of [['--mode', 'observe'], ['--mode', 'enforce'], ['--mode', 'enforce', '--allow-unsigned-pins']]) {
        const { stderr } = invoke([...launch, '--hold-on-return', ...flags, ...endpoint], 2);
        assert.match(stderr, /require enforce mode|require.*signed/i);
      }
    }
    assert.match(invoke([...cmd, '--help']).stdout, /--hold-on-return/);
  });

  test(cmd.join(' ') + ' preserves server options verbatim and applies only explicit proxy flags', t => {
    const { invoke, childArgs } = fixture(t);
    const custom = ['--mode', 'production', '--port', '2345', '--quiet', '--name', 'child', '--url', 'local'];
    assert.match(invoke([...launch, ...child, ...custom]).stderr, /observe mode/);
    assert.deepEqual(childArgs(), custom);
    const matching = ['--mode', 'enforce', '--fail-closed'];
    assert.match(invoke([...launch, ...matching, ...child, ...matching]).stderr, /enforce mode/);
    assert.deepEqual(childArgs(), matching);
    const owned = [...matching, '--access-profile', 'hidden-value', '--target-mode', 'off'];
    assert.match(invoke([...launch, '--pass-server-options', ...child, ...owned]).stderr, /observe mode/);
    assert.deepEqual(childArgs(), owned);
    assert.match(invoke([...launch, '--mode', 'enforce', '--pass-server-options', ...child, '--mode', 'observe']).stderr, /enforce mode/);
    assert.deepEqual(childArgs(), ['--mode', 'observe']);
  });

  test(cmd.join(' ') + ' stops on broken saved settings instead of falling back to observe', t => {
    const { file, invoke } = fixture(t);
    const folder = path.join(path.dirname(file), '.rugsnare');
    const config = path.join(folder, 'config.json');
    fs.mkdirSync(folder);
    for (const raw of ['{"mode":"enforce", "key":"hidden-value"', 'null', '[]', '"hidden-value"', '{"failMode":"typo"}']) {
      fs.writeFileSync(config, raw);
      for (const endpoint of [child, ['--url', 'https://example.invalid/mcp']]) {
        assert.match(invoke([...launch, ...endpoint], 2).stderr, /\.rugsnare\/config\.json/);
      }
      assert.equal(fs.readFileSync(config, 'utf8'), raw);
    }
    fs.rmSync(config);
    fs.mkdirSync(config);
    assert.match(invoke([...launch, ...child], 2).stderr, /config\.json/);
    fs.rmdirSync(config);
    if (process.platform !== 'win32') {
      fs.symlinkSync('missing-settings', config);
      assert.match(invoke([...launch, ...child], 2).stderr, /config\.json/);
      fs.unlinkSync(config);
    }
    assert.match(invoke([...launch, ...child]).stderr, /observe mode/);
    fs.writeFileSync(config, '\uFEFF{"mode":"enforce","failMode":"closed"}');
    assert.match(invoke([...launch, ...child]).stderr, /enforce mode/);
  });

  test(cmd.join(' ') + ' validates endpoints and ports before startup', t => {
    const { invoke } = fixture(t);
    for (const port of ['bogus', '1.2', '-1', '65536', '1e3', '0x10']) {
      assert.match(invoke([...launch, '--url', 'http://127.0.0.1/mcp', '--port', port], 2).stderr, /--port.*65535/);
    }
    for (const url of ['invalid', 'file:///hidden-value', 'http:/missing', 'https://host:99999/', 'ftp://host/mcp']) {
      assert.match(invoke([...launch, '--url', url], 2).stderr, /--url.*http/);
    }
    invoke([...launch, '--port', '0', ...child], 2);
    invoke([...launch, '--pass-server-options', '--url', 'http://127.0.0.1/mcp'], 2);
  });
}

test('wrap and unwrap reject unsupported flags before changing the MCP file or its backup', t => {
  const { file, backup, invoke } = fixture(t);
  const original = { mcpServers: { svc: { command: 'node' } } };
  fs.writeFileSync(file, JSON.stringify(original));
  for (const cmd of ['wrap', 'unwrap']) {
    const before = fs.readFileSync(file, 'utf8');
    const bak = fs.existsSync(backup) ? fs.readFileSync(backup, 'utf8') : null;
    for (const args of [
      ['svc', '--target-mode', 'enforce'], ['svc', '--mode', 'enforce'], ['svc', '--fail-closed'],
      ['svc', '--config', 'hidden-value'], ['--json', 'svc'], ['svc', 'extra'], ['svc', '--'],
    ]) {
      assert.match(invoke([cmd, ...args], 2).stderr, /only a server name.*rugsnare run --help/);
    }
    assert.match(invoke([cmd, '--help']).stdout, /rugsnare run --name/);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.equal(fs.existsSync(backup) ? fs.readFileSync(backup, 'utf8') : null, bak);
    invoke([cmd, 'svc']);
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), original);
  assert.equal(fs.existsSync(backup), false);
});

test('wrap rejects a launch requiring manual configuration before creating a backup', t => {
  const { file, backup, invoke } = fixture(t);
  for (const entry of [
    { command: 'node', args: ['app.js', '--mode', 'enforce'] },
    { command: 'node', args: ['app.js', '--fail-closed'] },
    { command: 'node', args: [123] },
    { url: 'file:///hidden-value' },
  ]) {
    const config = JSON.stringify({ mcpServers: { svc: entry } });
    fs.writeFileSync(file, config);
    const { stderr } = invoke(['wrap', 'svc'], 2);
    assert.match(stderr, Array.isArray(entry.args) && entry.args.some(a => typeof a !== 'string')
      ? /Server arguments must be an array of strings/
      : /Cannot wrap this launch/);
    assert.equal(fs.readFileSync(file, 'utf8'), config);
    assert.equal(fs.existsSync(backup), false);
  }
});
