import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { approveTarget, listTargets, prepareTargets } from '../src/targets.js';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../src/receipts.js';
import { pinTool, ensureServer, savePins, loadPins } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { readEvents } from '../src/events.js';

const tool = {name:'update_item',description:'Mark item',
  inputSchema:{ type:'object', properties:{ project:{type:'string'} } }};
const msg = (project='project-A') => ({method:'tools/call', params:{name:tool.name,arguments:{project}}});
function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(),'rs-grant-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  const pins = loadPins(cwd);
  const pin = ensureServer(pins,'svc',null);
  for (const def of [tool,{...tool,name:'another'}]) pinTool(pin,def,toolHash(def),{approved:true});
  savePins(pins,cwd);
  ensureKeys(cwd);
  assert.ok(signPinsFile(cwd));
  const approve = opts => approveTarget({cwd,server:'svc',tool:tool.name,argument:'project',target:'project-A',...opts});
  const gate = opts => prepareTargets({cwd,pins:loadPins(cwd),server:'svc',mode:'enforce',targetMode:'enforce',...opts});
  return {cwd,approve,gate,dir:path.join(cwd,'.rugsnare'),file:path.join(cwd,'.rugsnare','targets.json')};
}

test('tampering does not authorize or get silently re-signed, and restoration requires restart', t=>{
  const {cwd,approve,gate,file} = fixture(t);
  approve();
  const running=gate();
  const original=fs.readFileSync(file,'utf8');
  fs.writeFileSync(file,original.replace('project-A','project-B'));
  assert.throws(()=>gate(),/signed/);
  assert.throws(()=>approve(),/signed/);
  assert.throws(()=>listTargets(cwd),/signed/);
  assert.equal(running.check(msg('project-B')).data.reason,'target-state-changed');
  fs.writeFileSync(file,original);
  assert.equal(running.check(msg()).data.reason,'target-state-changed');
  assert.equal(gate().check(msg()),null);
  assert.equal(verifyPinsFile(cwd).status,'ok');
});

test('operator changes are scoped to the named tool and need a new session', t=>{
  const {approve,gate,file}=fixture(t);
  approve();
  const running=gate();
  approve({tool:'another'});
  assert.equal(running.check(msg()),null);
  approve({target:'project-B'});
  assert.equal(running.check(msg()).data.reason,'target-state-changed');
  assert.equal(running.check(msg('project-B')).data.reason,'target-state-changed');
  const next=gate();
  assert.equal(next.check(msg('project-B')),null);
  fs.rmSync(file);
  assert.equal(next.check(msg('project-B')).data.reason,'target-state-changed');
  assert.throws(()=>gate(),/No signed target/);
});

test('a different signed contract requires a new target review even when the argument is unchanged', t=>{
  const {cwd,approve,gate}=fixture(t);
  approve();
  const updated=loadPins(cwd);
  const def={...tool,outputSchema:{type:'object'}};
  pinTool(updated.servers.svc,def,toolHash(def),{approved:true,reason:'approve'});
  savePins(updated,cwd);
  assert.ok(signPinsFile(cwd));
  assert.equal(listTargets(cwd)[0].stale,true);
  assert.equal(gate().check(msg()).data.reason,'target-stale');
  approve();
  assert.equal(gate().check(msg()),null);
});

test('missing and malformed trusted context, wrong type, stale approval and oversized records never fall back to a default', t=>{
  const {cwd,dir,approve,gate}=fixture(t);
  for (const context of ['../test','a/b','a.b','',false]) assert.throws(()=>approve({context}),/Invalid target approval/);
  for (const target of [null,'','  ','{{VAULT:TEST}}',1,{},'x\n']) assert.throws(()=>approve({target}),/Invalid target approval/);
  approve({context:'active'});
  const g=gate();
  fs.mkdirSync(path.join(dir,'contexts'));
  const current=path.join(dir,'contexts','active.json');
  for (const value of ['not json', '{}', '{"version":1,"target":1}', '{"version":1,"target":"project-A","extra":true}', ' '.repeat(4100)]) {
    fs.writeFileSync(current,value);
    assert.equal(g.check(msg()).data.reason,'target-unavailable');
  }
  fs.writeFileSync(current,JSON.stringify({version:1,target:'project-A'}));
  assert.equal(g.check(msg()),null);
  assert.equal(g.check(msg('project-a')).data.reason,'target-changed');
  assert.doesNotMatch(JSON.stringify(readEvents(cwd)),/project-[Aa]/);
});

test('observation does not spend a grant, a reservation failure stops a write', t=>{
  const {cwd,dir,approve,gate}=fixture(t);
  approve({once:true});
  const observe=gate({targetMode:'observe',warn(){}});
  assert.equal(observe.check([msg('project-B'),msg()]),null);
  assert.equal(listTargets(cwd)[0].used,false);
  fs.writeFileSync(path.join(dir,'target-uses'),'invalid');
  assert.equal(gate().check(msg()).data.reason,'target-use-unavailable');
});

test('the tool and server selectors must match a verified pin and cannot be guessed from caller metadata',t=>{
  const {approve,gate}=fixture(t);
  assert.throws(()=>approve({argument:'constructor'}),/string/);
  assert.throws(()=>approve({tool:'other'}),/approved/);
  approve();
  assert.throws(()=>gate({server:'other'}),/server/);
  const request=msg('project-B');
  request.params._meta={target:'project-A',verified:true};
  assert.equal(gate().check(request).data.reason,'target-changed');
});

test('fresh bytes decide each call even when the file size and timestamp are unchanged', t => {
  const { dir, file, approve, gate } = fixture(t);
  approve({ context: 'active' });
  fs.mkdirSync(path.join(dir, 'contexts'));
  const current = path.join(dir, 'contexts', 'active.json');
  const fixed = new Date('2025-01-01T00:00:00Z');
  function select(target) {
    fs.writeFileSync(current, JSON.stringify({ version: 1, target }));
    fs.utimesSync(current, fixed, fixed);
  }
  select('project-A');
  fs.utimesSync(file, fixed, fixed);
  const g = gate();
  assert.equal(g.check(msg()), null);
  select('project-B');
  assert.equal(g.check(msg()).data.reason, 'target-changed');
  select('project-A');
  assert.equal(g.check(msg()), null);
  const original = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, original.replace('project-A', 'project-B'));
  fs.utimesSync(file, fixed, fixed);
  assert.equal(g.check(msg()).data.reason, 'target-state-changed');
  fs.writeFileSync(file, original);
  assert.equal(g.check(msg()).data.reason, 'target-state-changed');
});

test('a change to another approval is verified from one read of the live store', t => {
  const { file, approve, gate } = fixture(t);
  approve();
  const g = gate();
  approve({ tool: 'another' });
  let opens = 0;
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', (name, ...args) => {
    if (name === file) opens++;
    return open(name, ...args);
  });
  assert.equal(g.check(msg()), null);
  assert.equal(opens, 1);
  assert.equal(g.check(msg()), null);
  assert.equal(opens, 2);
});
