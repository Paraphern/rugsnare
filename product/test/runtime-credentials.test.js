import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { savePins } from '../src/pins.js';
import { ensureKeys, signPinsFile } from '../src/receipts.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const url = 'https://example.invalid/PRIVATE_URL';
const token = 'b'.repeat(64);
const launch = ['--name', 'demo', '--url', url, '--config', 'servers.json'];
const commands = [['doctor', '--runtime'], ['run'], ['canary', 'record']];

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-auth-check-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  const write = (file, value) => fs.writeFileSync(path.join(cwd, file),
    typeof value === 'string' ? value : JSON.stringify(value));
  function invoke(args, expected = 2, env = {}) {
    const r = spawnSync(process.execPath, [cli, ...args], {
      cwd, env: { HOME: cwd, USERPROFILE: cwd, PATH: process.env.PATH, ...env },
      encoding: 'utf8', timeout: 10000, input: '',
    });
    const output = r.stdout + r.stderr;
    assert.equal(r.status, expected, r.error?.message ?? output);
    assert.doesNotMatch(output, /PRIVATE_|listening on|HTTP proxy on/);
    assert.ok(!output.includes(token));
    return output;
  }
  return { cwd, write, invoke };
}

test('HTTP launches require the configured credential endpoint, including the original URL after wrapping', t => {
  const { write, invoke } = fixture(t);
  const original = { url: url + '/other', headers: { Authorization: 'Bearer PRIVATE_VALUE' } };
  const wrapped = { url: 'http://127.0.0.1:1/mcp', __rugsnare_original_command: original };
  write('servers.json', { mcpServers: { demo: wrapped } });
  for (const command of commands) {
    assert.match(invoke([...command, ...launch]), /credential mismatch.*--url.*No credentials were sent/);
  }
  original.url = url.replace('.invalid', '.invalid:443');
  write('servers.json', { mcpServers: { demo: wrapped } });
  assert.match(invoke(['doctor', '--runtime', ...launch], 0), /doctor: OK/);
  write('servers.json', { mcpServers: { demo: { url: url + '?query=PRIVATE_OTHER' } } });
  assert.match(invoke(['doctor', '--runtime', ...launch], 2, { MCP_AUTH_TOKEN: token }), /credential mismatch/);
  write('servers.json', { mcpServers: {} });
  assert.match(invoke(['doctor', '--runtime', ...launch], 2, { MCP_AUTH_TOKEN: token }), /No matching HTTP server/);
});

test('malformed configuration, URL and header errors do not quote credentials', t => {
  const { write, invoke } = fixture(t);
  write('servers.json', 'PRIVATE_BROKEN');
  for (const command of commands) assert.match(invoke([...command, ...launch]), /--config.*syntax/);
  assert.match(invoke(['scan', '--server', 'demo', '--url', 'file:///PRIVATE_VALUE']), /http\(s\)/);
  assert.match(invoke(['scan', '--server', 'demo', '--url', url, '--header', 'PRIVATE_VALUE']), /Name: Value/);
});

test('doctor checks the local profile token against the upstream URL without disclosing either', t => {
  const { cwd, write, invoke } = fixture(t);
  ensureKeys(cwd);
  savePins({ version: 1, servers: {} }, cwd);
  signPinsFile(cwd);
  write('.rugsnare/access-profiles.json', { version: 1, profiles: { reader: [] } });
  const args = ['doctor', '--runtime', '--name', 'demo', '--mode', 'enforce',
    '--access-profile', 'reader', '--access-token-env', 'LOCAL_TOKEN', '--url'];
  assert.match(invoke([...args, url + '?key=%62' + token.slice(1)], 2, { LOCAL_TOKEN: token }), /separate tokens/);
  assert.match(invoke([...args, url], 0, { LOCAL_TOKEN: token }), /doctor: OK/);
});

test('config refuses to replace unreadable settings and masks webhook credentials in routine output', t => {
  const { cwd, write, invoke } = fixture(t);
  fs.mkdirSync(path.join(cwd, '.rugsnare'));
  const file = '.rugsnare/config.json';
  const broken = '{"mode":"enforce","alertWebhook":"PRIVATE_VALUE"';
  write(file, broken);
  assert.match(invoke(['config', 'set', 'loopThreshold', '3']), /config\.json.*syntax/);
  assert.equal(fs.readFileSync(path.join(cwd, file), 'utf8'), broken);
  write(file, { mode: 'enforce' });
  const webhook = 'https://PRIVATE_USER:PRIVATE_PASS@example.invalid/PRIVATE_URL?token=PRIVATE_VALUE';
  assert.match(invoke(['config', 'set', 'alertWebhook', webhook], 0), /example\.invalid\/\[redacted\]/);
  assert.match(invoke(['config', 'list'], 0), /mode: "enforce"[\s\S]*example\.invalid\/\[redacted\]/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(cwd, file), 'utf8')).alertWebhook, webhook);
});
