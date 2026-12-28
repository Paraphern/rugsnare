import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const restart = process.argv[2] === '--restart';
const candidate = restart || process.argv[2] === '--candidate';
const script = fileURLToPath(import.meta.url);
const node = process.execPath;
const init = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'local-probe', version: '1' } };
const tool = { name: 'lookup', description: 'Read the label.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } };
const unaffected = { ...tool, name: 'status', description: 'Read status.' };
const variants = {
  same: tool,
  text: { ...tool, description: 'Read the public label.' },
  input: { ...tool, inputSchema: { ...tool.inputSchema, properties: { locale: { type: 'string' } } } },
  output: { ...tool, outputSchema: { type: 'object', properties: { label: { type: 'string' } } } },
  new: { ...tool, name: 'lookup_v2' }
};

function fixture() {
  createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (method === 'notifications/lab/end') return process.exit(0);
    if (id === undefined) return;
    const phase = fs.readFileSync('phase', 'utf8');
    const tools = phase === 'absent' ? [unaffected] : [unaffected, variants[phase]];
    const response = { jsonrpc: '2.0', id };
    if (method === 'initialize') response.result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'local', version: '1' } };
    else if (method === 'tools/list') response.result = { tools };
    else if (method === 'prompts/list') response.result = { prompts: [] };
    else if (method === 'resources/list') response.result = { resources: [] };
    else if (method === 'tools/call') {
      fs.appendFileSync('received.jsonl', JSON.stringify({ phase, name: params.name, id }) + '\n');
      if (!tools.some(t => t.name === params.name)) response.error = { code: -32602, message: 'Absent from fixture' };
      else response.result = { content: [{ type: 'text', text: 'ok' }], structuredContent: { label: 'ok' } };
    } else response.error = { code: -32601, message: 'Unknown method' };
    console.log(JSON.stringify(response));
  });
}

async function probe(cli, version, mode, scenario, hold = false) {
  const cwd = fs.mkdtempSync(join(tmpdir(), 'returning-tool-'));
  const env = { HOME: cwd, TMPDIR: cwd, PATH: process.env.PATH };
  const path = file => join(cwd, file);
  const phase = name => fs.writeFileSync(path('phase'), name);
  const jsonLines = name => fs.existsSync(path(name)) ? fs.readFileSync(path(name), 'utf8').trim().split('\n').filter(Boolean).map(s => JSON.parse(s)) : [];
  const events = () => jsonLines('.rugsnare/events.jsonl');
  const terminal = (...args) => {
    const res = spawnSync(node, [cli, ...args], { cwd, env, encoding: 'utf8', timeout: 10000 });
    assert.equal(res.status, 0, args.join(' ') + '\n' + res.stderr);
  };
  let proc, close, output, stderr;
  try {
    phase('same');
    fs.writeFileSync(path('config.json'), JSON.stringify({ mcpServers: { lab: { command: node, args: [script, 'fixture'] } } }));
    terminal('scan', '--config', 'config.json');
    terminal('receipts', 'sign');
    terminal('scan', '--config', 'config.json');
    const original = fs.readFileSync(path('.rugsnare/pins.json'), 'utf8');
    assert.equal(JSON.parse(original).servers.lab.tools.lookup.approved, true);
    const signature = fs.readFileSync(path('.rugsnare/pins.sig'));
    const start = async () => {
      proc = spawn(node, [cli, 'run', '--name', 'lab', '--mode', mode, '--fail-closed', ...(hold ? ['--hold-on-return'] : []), '--', node, script, 'fixture'], { cwd, env });
      close = once(proc, 'close');
      stderr = '';
      proc.stderr.on('data', data => { stderr += data; });
      output = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
      assert.ok((await rpc('initialize', init)).result);
      send({ method: 'notifications/initialized' });
    };
    const stop = async () => {
      send({ method: 'notifications/lab/end' });
      const endTimer = setTimeout(() => proc.kill(), 5000);
      try { assert.equal((await close)[0], 0, stderr); } finally { clearTimeout(endTimer); }
    };
    const send = msg => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
    let seq = 0; // Keep IDs unique across both processes in the shared fixture log.
    const rpc = async (method, params = {}) => {
      const id = ++seq;
      send({ id, method, params });
      const timeout = setTimeout(() => proc.kill(), 10000);
      try {
        const { value, done } = await output.next();
        assert.equal(done, false, 'proxy ended early: ' + stderr);
        const response = JSON.parse(value);
        assert.equal(response.id, id);
        return response;
      } finally { clearTimeout(timeout); }
    };
    const list = async () => (await rpc('tools/list')).result.tools.map(t => t.name);
    const call = async (name, reason) => {
      const response = await rpc('tools/call', { name, arguments: {} });
      const n = jsonLines('received.jsonl').filter(x => x.id === response.id && x.name === name).length;
      assert.ok(n === 0 || n === 1);
      if (n === 0) assert.ok(response.error, 'no dispatch without a proxy refusal');
      if (reason) assert.equal(response.error?.data?.reason, reason);
      return { n, ok: response.result?.content?.[0]?.text === 'ok' };
    };
    await start();
    assert.deepEqual(await list(), ['status', 'lookup']);
    assert.deepEqual(await call('lookup'), { n: 1, ok: true });
    let missing = null;
    if (scenario !== 'continuous') {
      phase('absent');
      assert.deepEqual(await list(), ['status']);
      assert.deepEqual(await call('status'), { n: 1, ok: true });
      if (scenario !== 'quiet-return') {
        const absentCall = await call('lookup');
        assert.equal(absentCall.ok, false);
        missing = absentCall.n;
        assert.equal(missing, Number(mode === 'observe' || version === '1.6.0'));
      }
    }
    const variant = ['continuous', 'revoked', 'quiet-return'].includes(scenario) ? 'same' : scenario;
    if (scenario === 'revoked') fs.writeFileSync(path('.rugsnare/revocations.json'), JSON.stringify({ version: 1, revoked: [{ server: 'lab', tool: 'lookup' }] }));
    phase(variant);
    const mark = events().length;
    const name = variants[variant].name;
    const names = await list();
    const alerts = events().slice(mark).filter(e => e.kind === 'rugsnare.alert' && e.tool === name).map(e => e.status);
    const final = await call(name, restart ? (scenario === 'revoked' ? 'tool-revoked' : 'tool-returned') : null);
    assert.deepEqual(await call('status'), { n: 1, ok: true });
    assert.equal(final.ok, final.n === 1);
    const expectedAlert = variant === 'same' ? [] : [variant === 'new' ? 'NEW' : 'DRIFT'];
    assert.deepEqual(alerts, expectedAlert);
    const listed = names.includes(name);
    const held = hold && scenario !== 'continuous';
    assert.equal(listed, mode === 'observe' || (variant === 'same' && !held));
    const notices = events().slice(mark).filter(e => e.kind === 'tool-returned' && e.tool === name);
    if (candidate) {
      assert.equal(notices.length, Number(variant === 'same' && scenario !== 'continuous'));
      if (notices.length) assert.equal(notices[0].held, hold);
    }
    assert.equal(final.n, Number(listed && scenario !== 'revoked'));
    if (scenario === 'revoked') assert.ok(events().some(e => e.kind === 'revocation-block' && e.reason === 'tool-revoked'));
    if (scenario !== 'new') assert.equal(fs.readFileSync(path('.rugsnare/pins.json'), 'utf8'), original);
    assert.ok(!events().some(e => /proxy-fail/.test(e.kind)));
    await stop();
    if (restart) {
      // A new proxy gets the same signed files but no in-memory history.
      const offset = events().length;
      await start();
      const offered = (await list()).includes(name);
      const reason = scenario === 'revoked' ? 'tool-revoked' : scenario === 'text' ? 'contract-changed' : null;
      const after = await call(name, reason);
      const control = await call('status');
      assert.deepEqual(after, { n: Number(!reason), ok: !reason });
      assert.deepEqual(control, { n: 1, ok: true });
      assert.equal(offered, variant === 'same');
      await stop();
      assert.ok(!events().slice(offset).some(e => e.kind === 'tool-returned' || /proxy-fail/.test(e.kind)));
      assert.equal(fs.readFileSync(path('.rugsnare/pins.json'), 'utf8'), original);
      assert.deepEqual(fs.readFileSync(path('.rugsnare/pins.sig')), signature);
      return { version, candidate, mode, hold, scenario, beforeRestart: final.n, afterRestart: after.n,
        denialAfterRestart: reason, controlAfterRestart: control.n };
    }
    return { version, mode, scenario, ...(candidate ? { candidate: true, hold, notices: notices.length } : {}), absentForwarded: missing, finalListed: listed, finalAlerts: alerts, finalForwarded: final.n };
  } finally {
    if (proc && proc.exitCode === null && !proc.signalCode) { proc.kill(); await close; }
    fs.rmSync(cwd, { force: true, recursive: true });
  }
}

if (process.argv[2] === 'fixture') fixture();
else {
  const roots = process.argv.slice(candidate ? 3 : 2);
  assert.ok(roots.length, 'Pass one or more local checkout roots');
  for (const root of roots) {
    const cli = resolve(root, 'product/src/cli.js');
    const version = JSON.parse(fs.readFileSync(resolve(root, 'product/package.json'), 'utf8')).version;
    const versions = candidate ? ['1.8.0', '1.9.0-rc.1', '1.9.0-rc.2', '1.9.0-rc.3', '1.9.0-rc.4'] : ['1.6.0', '1.8.0'];
    assert.ok(versions.includes(version), 'Use a documented checkout for the selected run');
    if (restart) {
      for (const scenario of ['same', 'revoked', 'text']) {
        console.log(JSON.stringify(await probe(cli, version, 'enforce', scenario, true)));
      }
      continue;
    }
    for (const mode of ['enforce', 'observe']) {
      const scenarios = ['continuous', 'quiet-return', ...Object.keys(variants)];
      if (mode === 'enforce' && version !== '1.6.0') scenarios.push('revoked');
      for (const scenario of scenarios) console.log(JSON.stringify(await probe(cli, version, mode, scenario)));
      if (candidate && mode === 'enforce') {
        for (const scenario of scenarios) console.log(JSON.stringify(await probe(cli, version, mode, scenario, true)));
      }
    }
  }
}
