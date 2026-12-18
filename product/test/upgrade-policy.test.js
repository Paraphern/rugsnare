import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPins, pinsPath, policyVersionFor } from '../src/pins.js';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../src/receipts.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const mcp = fileURLToPath(new URL('../src/mcp-server.js', import.meta.url));
const good = { command: process.execPath, args: [mcp] };
const bad = { command: process.execPath, args: ['-e', 'process.exit(1)'] };
const scan = ['scan', '--config', 'operator.json'];
function setup(t, names = ['test'], signed = true) {
  const cwd = fs.mkdtempSync(path.join(tmpdir(), 'rs-upgrade-'));
  t.after(() => fs.rmSync(cwd, { force:true, recursive:true, maxRetries:3 }));
  const file = base => path.join(cwd, '.rugsnare', base);
  const config = mcpServers => fs.writeFileSync(path.join(cwd, 'operator.json'), JSON.stringify({mcpServers}));
  const run = (args, code=0) => {
    const r = spawnSync(process.execPath, [cli,...args], {cwd, encoding:'utf8', timeout:20000,
      env:{ PATH:process.env.PATH, HOME:cwd, USERPROFILE:cwd }});
    assert.equal(r.status, code, r.error?.message ?? [args.join(' '),r.stdout,r.stderr].join('\n'));
    return r;
  };
  config(Object.fromEntries(names.map(name=>[name,good])));
  run(scan);
  const pins=loadPins(cwd);
  pins.policyVersion='rugsnare-1.7.3';
  fs.writeFileSync(pinsPath(cwd), JSON.stringify(pins));
  if (signed) { ensureKeys(cwd); signPinsFile(cwd); }
  const bytes = () => (signed ? ['pins.json','pins.sig','pins.pub.pem'] : ['pins.json']).map(p => fs.readFileSync(file(p)));
  return {cwd,run,config,file,bytes};
}

test('POLICY is the only finding in JSON and SARIF, even if tools share names', t=>{
  const {run,bytes}=setup(t,['first','second']);
  const before=bytes();
  const result=run(['diff','--json'],1);
  const report=JSON.parse(result.stdout);
  assert.equal(report.length,1);
  assert.equal(report[0].verdicts[0].driftType,'POLICY');
  assert.match(result.stderr,/1 finding/);
  const sarif=JSON.parse(run(['diff','--sarif'],1).stdout);
  const findings=sarif.runs[0].results;
  assert.equal(findings.length,1);
  assert.equal(findings[0].ruleId,'RS005');
  assert.equal(findings[0].properties.currentPolicy,policyVersionFor());
  assert.equal(findings[0].properties.pinnedUnder,'rugsnare-1.7.3');
  assert.match(findings[0].message.text,/migrate check/);
  assert.deepEqual(bytes(),before);
});

test('missing servers, a failed scan and a partial scan cannot sign an upgraded baseline', t=>{
  const {run,config,bytes,file}=setup(t,['first','second']);
  const before=bytes();
  assert.match(run([...scan,'--server','first'],2).stderr,/all previously pinned/);
  assert.match(run(['approve','first'],2).stderr,/migrate check/);
  assert.match(run(['target','approve','first','pins_report','project','blue'],2).stderr,/migrate check/);
  for (const first of [good,bad]) {
    config({first,second:bad});
    const result=run([...scan,'--json'],2);
    const report=JSON.parse(result.stdout);
    assert.equal(report.committed,false);
    assert.ok(report.failed>0);
    assert.match(result.stderr,/No definitions or signatures/);
    assert.deepEqual(bytes(),before);
    assert.equal(fs.existsSync(file('backups')),false);
  }
});

test('a failed rescan under the same policy preserves the existing pin and signature bytes',t=>{
  const {run,config,bytes}=setup(t);
  run(scan);
  const before=bytes();
  config({test:bad});
  run(scan,2);
  assert.deepEqual(bytes(),before);
});

for (const signed of [true,false]) {
  test('complete policy transition and explicit rollback preserve the original bytes, signed=' + signed, t=>{
    const {cwd,run,bytes}=setup(t,['test'],signed);
    const before=bytes();
    const result=run([...scan,'--json']);
    const {backup,committed}=JSON.parse(result.stdout);
    assert.match(backup,/^[0-9a-f]{64}$/);
    assert.equal(committed,true);
    if (!signed) assert.match(result.stderr,/remain unsigned/);
    assert.equal(loadPins(cwd).policyVersion,policyVersionFor());
    assert.equal(verifyPinsFile(cwd).status,signed?'ok':'nokey');
    run(['diff']);
    run(['migrate','rollback',backup,'--confirm']);
    assert.deepEqual(bytes(),before);
    run(['diff'],1);
  });
}

test('refuse wrapped discovery before executing a proxy or its hidden original',t=>{
  const {run,config,bytes,cwd}=setup(t);
  const before=bytes();
  const marker={command:process.execPath,args:['-e',"require('node:fs').writeFileSync('called','')"]};
  config({test:{...marker,__rugsnare_original_command:marker}});
  assert.match(run(scan,2).stderr,/reviewed original/);
  assert.equal(fs.existsSync(path.join(cwd,'called')),false);
  assert.deepEqual(bytes(),before);
});

test('a mismatched signing key cannot replace the original trust root', t=>{
  const {cwd,run,bytes,file}=setup(t);
  const before=bytes();
  fs.rmSync(file('keys'),{ recursive:true });
  ensureKeys(cwd);
  run(scan,2);
  assert.deepEqual(bytes(),before);
  assert.equal(verifyPinsFile(cwd).status,'ok');
});
