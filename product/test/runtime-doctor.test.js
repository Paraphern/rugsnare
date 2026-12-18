import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureServer, savePins, pinTool } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { ensureKeys, signPinsFile } from '../src/receipts.js';
import { approveTarget, listTargets, prepareTargets } from '../src/targets.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const token = 'b'.repeat(64);
const tool = {name: 'read', description: 'Read data', inputSchema: {
  type: 'object', properties: { project: {type: 'string'} }
}};
const command = { command: process.execPath, args: ['-e', "require('node:fs').writeFileSync('spawned','PRIVATE_VALUE')"] };
const options = ['--runtime', '--name', 'demo', '--mode', 'enforce', '--target-mode', 'enforce'];
const stdio = ['--', command.command, ...command.args];
const ctx = {version: 1, target: 'PRIVATE_TARGET'};

function setup(t, endpoint = command) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-runtime-doctor-'));
  t.after(() => fs.rmSync(cwd, {force:true, recursive:true, maxRetries:3}));
  const state = path.join(cwd, '.rugsnare');
  const pins = { version:1, servers:{} };
  const sp = ensureServer(pins, 'demo', endpoint);
  pinTool(sp, tool, toolHash(tool));
  const sign = () => { savePins(pins, cwd); signPinsFile(cwd); };
  ensureKeys(cwd);
  sign();
  const write = (name, data) => fs.writeFileSync(path.join(state, name), typeof data === 'string' ? data : JSON.stringify(data));
  fs.mkdirSync(path.join(state, 'contexts'));
  write('contexts/current.json', ctx);
  approveTarget({cwd, server:'demo', tool:'read', argument:'project', target:ctx.target, once:true, context:'current'});
  const doctor = (args = [], expected = 0, env = {}) => {
    const result = spawnSync(process.execPath, [cli, 'doctor', ...args], {cwd, encoding:'utf8', timeout:15000,
      env:{ HOME:cwd, USERPROFILE:cwd, PATH:process.env.PATH, ...env }});
    const text = result.stdout + result.stderr;
    assert.equal(result.status, expected, result.error?.message ?? text);
    assert.doesNotMatch(text, /PRIVATE_|\x1b/);
    assert.ok(!text.includes(token));
    assert.ok(!fs.existsSync(path.join(cwd, 'spawned')));
    return text;
  };
  return {cwd, state, pins, sp, sign, write, doctor};
}

test('doctor reads defaults and proposed enforcement without starting a child or spending the single use', t => {
  const {cwd, state, doctor, write} = setup(t);
  const events = path.join(state, 'events.jsonl');
  const before = fs.readFileSync(events);
  assert.match(doctor(), /stdio defaults.*contract observe.*target off.*description strict.*fail-open/);
  write('config.json', {mode:'enforce', failMode:'closed'});
  assert.match(doctor(), /stdio defaults.*contract enforce.*target off.*fail-closed/);
  write('config.json', {mode:'observe'});
  const report = doctor([...options, '--cosmetic-mode', 'reviewed-text', ...stdio]);
  assert.match(report, /stdio launch.*contract enforce.*target enforce.*description reviewed-text.*fail-closed/);
  assert.match(report, /Target approvals in scope: 1/);
  assert.doesNotMatch(report, /\[target-/);
  assert.equal(listTargets(cwd)[0].used, false);
  assert.deepEqual(fs.readFileSync(events), before);
  assert.equal(fs.existsSync(path.join(state, 'target-uses')), false);
});

test('doctor distinguishes a switched, missing, previously consumed and stale destination without printing IDs', t => {
  const {cwd, state, pins, sp, sign, write, doctor} = setup(t);
  const args = [...options, ...stdio];
  write('contexts/current.json', {version:1, target:'PRIVATE_OTHER'});
  assert.match(doctor(args), /target-changed/);
  fs.rmSync(path.join(state, 'contexts/current.json'));
  assert.match(doctor(args), /target-unavailable/);
  write('contexts/current.json', ctx);
  const gate = prepareTargets({cwd, mode:'enforce', server:'demo', targetMode:'enforce', pins, endpoint:command});
  assert.equal(gate.check({method:'tools/call', params:{name:'read', arguments:{project:ctx.target}}}), null);
  assert.match(doctor(args), /target-consumed/);
  sp.tools.read.hash = '1'.repeat(64);
  sign();
  assert.match(doctor(args), /target-stale/);
  write('targets.json', 'PRIVATE_TOKEN');
  assert.match(doctor(args, 2), /Cannot verify target approvals/);
});

test('doctor surfaces approval expiry, profile exclusions and independent revocation', t => {
  const {sp, sign, write, doctor} = setup(t);
  sp.tools.read.pinnedAt = '2000-01-01T00:00:00.000Z';
  sign();
  assert.match(doctor([...options,'--approval-max-age','60', ...stdio]), /approval-expired/);
  const args = [...options, '--access-profile', 'PRIVATE_PROFILE', ...stdio];
  write('access-profiles.json', 'PRIVATE_BAD');
  assert.match(doctor(args, 2), /access-profiles.json/);
  write('access-profiles.json', {version:1, profiles:{PRIVATE_PROFILE:[]}});
  write('revocations.json', {version:1, revoked:[{server:'demo', tool:'read'}]});
  const result = doctor(args);
  assert.match(result, /profile-denied/);
  assert.match(result, /tool-revoked/);
  write('revocations.json', '{PRIVATE_BAD');
  assert.match(doctor([], 2), /revocation-state-unavailable/);
});

test('doctor checks an HTTP profile and credential separation without contacting an upstream', t => {
  const url = 'http://127.0.0.1:1/PRIVATE_URL';
  const {doctor, write} = setup(t, {url});
  write('access-profiles.json',{version:1, profiles:{reader:[{server:'demo', tools:['read']}]}});
  const args = [...options, '--url', url, '--access-profile', 'reader', '--access-token-env', 'PRIVATE_LOCAL'];
  assert.match(doctor(args, 2), /environment variable is missing/);
  assert.match(doctor(args, 2, {PRIVATE_LOCAL:token, MCP_AUTH_TOKEN:token}), /separate tokens/);
  assert.match(doctor(args, 0, {PRIVATE_LOCAL:token}), /HTTP launch.*target enforce/);
  assert.match(doctor([...options, '--url', url + '2'], 2), /target-endpoint/);
});

test('doctor checks discovered wrapper settings and rejects ambiguous launch flags without disclosing configuration', t => {
  const {cwd, write, doctor} = setup(t);
  const file = path.join(cwd, '.mcp.json');
  const w = {command:'npx', args:['-y','rugsnare','run','--name','demo',...stdio], __rugsnare_original_command:command};
  const save = () => fs.writeFileSync(file, JSON.stringify({mcpServers:{demo:w}}));
  save();
  assert.match(doctor(), /stdio wrapper 1.*target off/);
  w.args.push('--mode', 'enforce');
  save();
  assert.match(doctor(), /wrapper\(s\) need review/);
  assert.match(doctor(['--runtime','--name','demo',...stdio,'--mode','enforce'], 2), /before --/);
  write('config.json', '{PRIVATE_INVALID');
  assert.match(doctor([], 2), /config.json/);
});

test('doctor catches an older signed policy before a proposed target or profile launch', t => {
  const {cwd, state, pins, doctor, write} = setup(t);
  pins.policyVersion = 'rugsnare-0.1.0';
  write('pins.json', pins);
  signPinsFile(cwd);
  const bytes = fs.readFileSync(path.join(state, 'pins.json'));
  assert.match(doctor(), /\[POLICY\].*migrate check/);
  assert.match(doctor([...options, ...stdio], 2), /\[POLICY\].*migrate check/);
  assert.match(doctor(['--runtime', '--name', 'demo', '--target-mode', 'observe', ...stdio], 2), /\[POLICY\].*migrate check/);
  assert.deepEqual(fs.readFileSync(path.join(state, 'pins.json')), bytes);
});
