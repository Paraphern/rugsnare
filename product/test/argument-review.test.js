import { test } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../src/receipts.js';
import { loadPins, ensureServer, savePins, pinTool, pinsPath } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { readEvents } from '../src/events.js';
import { approveArgumentReview, compareArguments, prepareArgumentReview, supportedSchema,
  validateArgumentMode, valueVerdict } from '../src/argument-review.js';

const schema = (values = ['a'], extra = {}) => ({ type: 'object', additionalProperties: false,
  properties: { choice: { type: 'string', enum: values } }, required: ['choice'], ...extra });
const before = { name:'lookup', description:'Read one label.', inputSchema:schema() };
const after = { ...before, inputSchema:schema(['a','b']) };
const msg = (args, name = 'lookup') => ({ method:'tools/call', params:{ name, arguments:args } });
const endpoint = { command:'local-reader', args:['--labels'] };
const base = { server:'lab', tool:'lookup', before, after, readOnly:true, endpoint };

function rig(t, reviewed = before, launch = endpoint) {
  const cwd = fs.mkdtempSync(join(tmpdir(),'argument-review-'));
  t.after(() => fs.rmSync(cwd,{force:true,recursive:true,maxRetries:3}));
  const pins = loadPins(cwd);
  const srv = ensureServer(pins,'lab',launch);
  pinTool(srv,reviewed,toolHash(reviewed));
  savePins(pins,cwd);
  ensureKeys(cwd);
  assert.ok(signPinsFile(cwd));
  const options = { cwd, server:'lab', mode:'enforce', argumentMode:'verified-read', endpoint, pins };
  const approve = (fields={}) => approveArgumentReview({ cwd, ...base, ...fields });
  const start = (fields={}) => prepareArgumentReview({ ...options, ...fields });
  return { cwd, pins, approve, start, file:join(cwd,'.rugsnare','argument-reviews.json') };
}

test('independent input verdicts cover overlap, new, old, neither and unknown', () => {
  const classify = (a,b,args) => compareArguments(a,b,args).decision;
  assert.equal(classify(before,after,{choice:'a'}),'shared');
  assert.equal(classify(before,after,{choice:'b'}),'new-only');
  assert.equal(classify(after,before,{choice:'b'}),'old-only');
  assert.equal(classify(before,after,{choice:'x'}),'neither');
  assert.equal(classify(before,after,{}),'neither');
  assert.equal(classify(before,after,null),'unknown');
  assert.equal(classify(before,{ ...after,name:'other' },{choice:'a'}),'unknown');
  const disjoint = { ...after, inputSchema:schema(['c']) };
  assert.equal(classify(before,disjoint,{choice:'a'}),'old-only');
  assert.equal(classify(before,disjoint,{choice:'c'}),'new-only');
  const nested = s => ({ name:'lookup', inputSchema:{ type:'object', properties:{ filter:s }, required:['filter'] } });
  assert.equal(classify(nested(before.inputSchema),nested(after.inputSchema),{filter:{choice:'b'}}),'new-only');
  const open = nested(schema(['a'], {additionalProperties:true}));
  assert.equal(classify(open,nested(schema()),{filter:{choice:'a',detail:'x'}}),'old-only');
  assert.equal(classify(open,nested(schema(['a'],{properties:{detail:{type:'string'}},additionalProperties:true})),
    {filter:{choice:'a',detail:'x'}}),'shared');
});

test('schema preflight visits unexercised fields and rejects ambiguous or over-budget inputs', () => {
  for (const hidden of [
    { $ref:'#' }, { oneOf:[true] }, { anyOf:[] }, { allOf:[] }, { $schema:'unsupported' },
    { required:['name','name'] }, { pattern:'ok' }, { enum:['a','a'] }, { default:'x' },
    { minLength:0.1 }, { items:[{}] }, { type:['string','string'] },
  ]) {
    const s = schema();
    s.properties.unused = hidden;
    assert.equal(supportedSchema(s), false);
    assert.deepEqual(compareArguments(before,{ ...after,inputSchema:s },{choice:'a'}),
      { previous:'accepted', current:'unknown', decision:'unknown' });
  }
  let deep = { type:'string' };
  for (let i=0;i<30;i++) deep = { items:deep };
  assert.equal(supportedSchema(deep),false);
  assert.equal(valueVerdict({type:'array'},Array(8192).fill(1)),'unknown');
  assert.equal(valueVerdict({type:'number'},Number.MAX_SAFE_INTEGER+1),'unknown');
  assert.equal(valueVerdict({type:'string',minLength:2},'🐈'),'rejected');
  assert.equal(valueVerdict({type:'array',items:{type:'integer'}},[1,2]),'accepted');
});

test('off remains inert and shadow records only aggregate decisions, never arguments or grants', t => {
  const { start, cwd } = rig(t);
  const catalog = [after];
  assert.throws(() => validateArgumentMode('allow'));
  const off = start({argumentMode:undefined});
  assert.equal(off.prepare(catalog),catalog);
  off.observe(msg({choice:'b'}));
  assert.equal(off.check(msg({choice:'b'})),null);
  const shadow = start({argumentMode:'shadow'});
  assert.deepEqual(shadow.prepare(catalog),catalog);
  shadow.observe(msg({choice:'b'}));
  assert.equal(shadow.check(msg({choice:'private-value'})),null);
  const rows = readEvents(cwd).filter(r => r.kind === 'argument-review');
  assert.deepEqual(rows.map(r => [r.phase,r.decision]),[['client','new-only'],['dispatch','neither']]);
  assert.ok(!JSON.stringify(rows).includes('private-value'));
});

test('a hint never substitutes for the operator decision and exact signed endpoint', t => {
  const { approve, start } = rig(t);
  assert.throws(() => start(),/signed/);
  assert.throws(() => approve({readOnly:false}),/read-only/);
  assert.throws(() => approve({endpoint:{command:'other',args:[]}}),/signed/);
  assert.throws(() => approve({tool:'other'}),/read-only/);
  const hinted = { ...before, annotations:{readOnlyHint:true} };
  assert.throws(() => approve({readOnly:false,before:hinted,after:{...after,annotations:hinted.annotations}}));
  assert.throws(() => approve({before:hinted,after:{...after,annotations:hinted.annotations}}));
  approve({accessProfile:'reader'});
  for (const opts of [{mode:'observe'}, {allowUnsignedPins:true}, {endpoint:undefined},
    {endpoint:{command:'other',args:[]}}, {server:'other'}, {accessProfile:'other'}]) {
    assert.throws(() => start({accessProfile:'reader',...opts}),/signed/);
  }
  assert.throws(() => start(),/signed/);
  assert.ok(start({accessProfile:'reader'}));
});

test('only a single exact widening is eligible, never prose, output, defaults, annotations or a route edit', t => {
  const { approve, start } = rig(t);
  const changes = [
    { description:'Read two labels.' }, { description:'Read 2 labels.' }, { description:'Read one label' },
    { outputSchema:schema() }, { annotations:{ readOnlyHint:true } }, { _meta:{source:'another'} },
    { inputSchema:schema(['a','b'],{default:{choice:'b'}}) },
    { inputSchema:schema(['a','b'],{additionalProperties:true}) },
    { inputSchema:schema(['b','c']) }, { inputSchema:schema(['a','b'],{required:[]}) },
    { inputSchema:schema(['a','b'],{anyOf:[{}]}) },
  ];
  for (const change of changes) assert.throws(() => approve({after:{...after,...change}}),/read-only/);
  approve();
  const review = start();
  for (const change of changes) {
    const live = { ...after,...change };
    assert.deepEqual(review.prepare([live]),[live]);
    assert.ok(review.check(msg({choice:'a'})));
  }
});

test('only actual shared inputs pass after discovery, including reordered descriptors', t => {
  const { approve, start, cwd } = rig(t);
  const pins = fs.readFileSync(pinsPath(cwd));
  approve();
  const r = start();
  const shared = msg({choice:'a'});
  assert.ok(r.check(shared));
  assert.deepEqual(r.prepare([{ inputSchema:after.inputSchema, description:after.description, name:after.name }]),[before]);
  assert.equal(r.check(shared,7,7),null);
  assert.equal(r.check(shared,8,7).data.reason,'catalog-refreshing');
  for (const args of [{choice:'b'}, {}, {choice:'a',detail:'extra'}, {choice:'private'}, null]) {
    assert.equal(r.check(msg(args)).data.reason,'contract-changed');
  }
  assert.equal(r.check(msg({},'other')),null);
  r.invalidate();
  assert.ok(r.check(shared));
  r.prepare([after,after]);
  assert.ok(r.check(shared));
  r.prepare([after]);
  assert.equal(r.check(shared),null);
  assert.deepEqual(fs.readFileSync(pinsPath(cwd)),pins);
  assert.equal(verifyPinsFile(cwd).status,'ok');
  assert.ok(!JSON.stringify(readEvents(cwd)).includes('private'));
});

for (const state of ['pin', 'grant', 'signature', 'missing grant']) {
  test('a failed state check stays closed after restoring the ' + state, t => {
    const { cwd, file, approve, start } = rig(t);
    approve();
    const r = start();
    r.prepare([after]);
    const path = state === 'pin' ? pinsPath(cwd) :
      state === 'signature' ? join(cwd,'.rugsnare','pins.sig') : file;
    const original = fs.readFileSync(path);
    if (state === 'missing grant') fs.unlinkSync(path);
    else fs.writeFileSync(path,'{}');
    assert.ok(r.check(msg({choice:'a'})));
    assert.throws(() => start());
    fs.writeFileSync(path,original);
    r.prepare([after]);
    assert.ok(r.check(msg({choice:'a'})));
    assert.equal(start().prepare([after])[0].inputSchema.properties.choice.enum.length,1);
  });
}

test('mutating a presented schema never widens the snapshot used for dispatch', t => {
  const { approve, start } = rig(t);
  approve();
  const review = start();
  const [presented] = review.prepare([structuredClone(after)]);
  presented.inputSchema.properties.choice.enum.push('b');
  assert.equal(review.check(msg({choice:'b'})).data.reason,'contract-changed');
});

test('CLI issues a scoped review and a real stdio child receives only the shared input',
  {timeout:30000}, async t => {
    const cli = fileURLToPath(new URL('../src/cli.js',import.meta.url));
    const {cwd,file} = rig(t,structuredClone(before),{command:process.execPath,args:['reader.cjs']});
    const options = {cwd,env:{HOME:cwd,USERPROFILE:cwd,PATH:process.env.PATH}};
    const invoke = (args,expected) => {
      const result = spawnSync(process.execPath,[cli,...args],{...options,encoding:'utf8',timeout:10000});
      assert.equal(result.status,expected,result.error?.message ?? result.stderr);
      return result.stdout;
    };
    fs.writeFileSync(join(cwd,'before.json'),JSON.stringify(before));
    fs.writeFileSync(join(cwd,'after.json'),JSON.stringify(after));
    const args = ['arguments','approve','--server','lab','--tool','lookup','--before','before.json','--after','after.json'];
    invoke(args,2);
    assert.ok(!fs.existsSync(file));
    const row = JSON.parse(invoke([...args,'--read-only'],0));
    assert.equal(row.tool,'lookup');
    assert.notEqual(row.beforeHash,row.afterHash);
    const launch = ['run','--name','lab','--mode','enforce','--argument-mode','verified-read','--',process.execPath];
    invoke([...launch,'-e',"require('node:fs').writeFileSync('wrong-endpoint','')"],2);
    assert.ok(!fs.existsSync(join(cwd,'wrong-endpoint')));
    fs.writeFileSync(join(cwd,'reader.cjs'),[
      "const fs = require('node:fs');",
      "const tool = JSON.parse(fs.readFileSync('after.json','utf8'));",
      "require('node:readline').createInterface({input:process.stdin}).on('line',line => {",
      " const {id,method,params} = JSON.parse(line);",
      " if (method === 'tools/call') fs.appendFileSync('received',params.arguments.choice);",
      " const result = method === 'tools/list' ? {tools:[tool]} : {content:[]};",
      " console.log(JSON.stringify({jsonrpc:'2.0',id,result}));",
      "});",
    ].join('\n'));
    const child = spawn(process.execPath,[cli,...launch,'reader.cjs'],options);
    const closed = once(child,'close');
    const output = createInterface({input:child.stdout})[Symbol.asyncIterator]();
    let errors = '';
    child.stderr.on('data',chunk => { errors += chunk; });
    async function send(id,message) {
      child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,...message}) + '\n');
      const line = await output.next();
      assert.equal(line.done,false,errors);
      const response = JSON.parse(line.value);
      assert.equal(response.id,id);
      return response;
    }
    const timer = setTimeout(() => child.kill(),12000);
    try {
      assert.deepEqual((await send(1,{method:'tools/list'})).result.tools,[before]);
      assert.ok((await send(2,msg({choice:'a'}))).result);
      assert.equal((await send(3,msg({choice:'b'}))).error.data.reason,'contract-changed');
      child.stdin.end();
      assert.equal((await closed)[0],0,errors);
      assert.equal(fs.readFileSync(join(cwd,'received'),'utf8'),'a');
    } finally {
      clearTimeout(timer);
      if (child.exitCode === null && !child.signalCode) { child.kill(); await closed; }
    }
  });
