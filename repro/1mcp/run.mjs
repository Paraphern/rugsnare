import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../product/src/cli.js', import.meta.url));
const fixture = fileURLToPath(new URL('./upstream.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'rugsnare-1mcp-'));
const config = join(dir, 'upstreams.json');
const agent = join(dir, 'node_modules/@1mcp/agent/build/index.js');
const home = join(dir, 'home');

function configure(betaName) {
  const server = name => ({ command: process.execPath, args: [fixture, name] });
  writeFileSync(config, JSON.stringify({ mcpServers: { alpha: server('echo'), beta: server(betaName) } }));
}

function run(command, expected) {
  const processResult = spawnSync(process.execPath, [cli, command, '--config', 'mcp.json', '--json', '--timeout', '30000'], {
    cwd: dir, encoding: 'utf8', timeout: 60000, env: { PATH: process.env.PATH, HOME: home },
  });
  if (processResult.error) throw processResult.error;
  assert.equal(processResult.status, expected, processResult.stderr + processResult.stdout);
  return JSON.parse(processResult.stdout);
}

try {
  mkdirSync(home);
  const install = spawnSync('npm', ['install', '--prefix', dir, '--no-audit', '--no-fund', '--ignore-scripts', '@1mcp/agent@0.39.8'], { stdio: 'inherit' });
  if (install.error) throw install.error;
  assert.equal(install.status, 0, 'npm install failed');
  writeFileSync(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: {
    aggregate: { command: process.execPath, args: [agent, 'serve', '--transport=stdio', '--config', config, '--config-dir', dir] },
  } }));
  configure('echo');
  run('scan', 0);
  run('diff', 0);
  console.log('Before rename: clean');
  configure('echo_v2');
  const [{ verdicts }] = run('diff', 1);
  assert.ok(verdicts.some(v => v.route?.server === 'alpha' && v.route.upstreamIdentity === 'echo' && v.status === 'UNCHANGED'));
  const findings = verdicts.filter(v => v.status !== 'UNCHANGED')
    .map(v => [v.status, v.route.server, v.route.upstreamIdentity]).sort();
  assert.deepEqual(findings, [['NEW', 'beta', 'echo_v2'], ['REMOVED', 'beta', 'echo']]);
  for (const [status, server, tool] of findings) console.log(status + ' ' + server + ' / ' + tool);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
