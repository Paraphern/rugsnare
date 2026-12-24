import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { verifyRiskReview, signRiskReview } from '../src/risk-review.js';
import { toolHash } from '../src/hash.js';
import { pinTool, ensureServer, savePins, compareTools, policyVersionFor } from '../src/pins.js';
import { ensureKeys, signPinsFile, pinsSigPath, verifyPinsFile } from '../src/receipts.js';
import { compareReview } from '../src/review-cli.js';
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const tool = { name:'summary', description:'Read one', annotations:{readOnlyHint:true},
  inputSchema:{ type:'object', properties:{ period:{type:'string',enum:['a','b']} } } };
function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(),'review-offline-'));
  t.after(() => rmSync(cwd,{recursive:true,force:true,maxRetries:3}));
  const pins = { version:1, policyVersion:policyVersionFor(), servers:{} };
  const sp = ensureServer(pins,'lab',{command:'inert',args:[]});
  pinTool(sp,tool,toolHash(tool));
  savePins(pins,cwd);
  ensureKeys(cwd);
  assert.ok(signPinsFile(cwd));
  return { cwd, pins, sp, options:{cwd,server:'lab',tool:tool.name,scope:'demo',level:'write'} };
}
test('only an operator-signed judgment for the exact approved tool and scope verifies',t=>{
  const {cwd,pins,sp,options}=setup(t);
  const bytes = readFileSync(pinsSigPath(cwd));
  for (const level of ['read-only','write','destructive','unknown']) {
    const row=signRiskReview({...options,level});
    const result=verifyRiskReview(options,row);
    assert.equal(result.level,level);
    assert.equal(result.status,'verified');
    assert.doesNotMatch(JSON.stringify(row),/summary|Read one|demo|inert/);
    for(const invalid of [{...row,level:'other'},{...row,signature:'0'.repeat(128)},{...row,grant:true}]){
      assert.equal(verifyRiskReview(options,invalid).status,'unverified');
    }
    assert.equal(verifyRiskReview({...options,scope:'other'},row).level,'unknown');
  }
  assert.deepEqual(readFileSync(pinsSigPath(cwd)),bytes);
  const record=signRiskReview(options);
  assert.equal(verifyRiskReview(options,{...record,level:'read-only'}).status,'unverified');
  sp.cmd.args=['different'];
  savePins(pins,cwd);
  assert.ok(signPinsFile(cwd));
  assert.equal(verifyRiskReview(options,record).status,'unverified');
  const current=signRiskReview(options);
  sp.tools[tool.name].annotations={readOnlyHint:false};
  savePins(pins,cwd);
  assert.ok(signPinsFile(cwd));
  assert.equal(verifyRiskReview(options,current).status,'unverified');
  pins.policyVersion='earlier';
  savePins(pins,cwd);
  assert.ok(signPinsFile(cwd));
  assert.throws(()=>signRiskReview(options),/current signed/);
});
test('unsigned, unapproved and different signers cannot supply a trusted classification',t=>{
  const a=setup(t), b=setup(t);
  const record=signRiskReview(a.options);
  assert.equal(verifyRiskReview(b.options,record).status,'unverified');
  a.sp.tools.summary.approved=false;
  savePins(a.pins,a.cwd);
  signPinsFile(a.cwd);
  assert.throws(()=>signRiskReview(a.options),/approved tool/);
  rmSync(pinsSigPath(b.cwd));
  assert.throws(()=>signRiskReview(b.options));
  assert.equal(verifyRiskReview(b.options,record).status,'unverified');
});
test('02 shared arguments cannot transfer approval after scope, policy or schema changes',()=>{
  const before={ upstream:'fixture',scope:'team',originalName:'summary',target:'local',policyRevision:'v1',tool };
  const data={before,after:structuredClone(before),arguments:{period:'a'}};
  assert.equal(compareReview(data).approval_applies,null);
  for(const key of ['upstream','scope','policyRevision','target','originalName']){
    const result=compareReview({...data,after:{...before,[key]:'new'}});
    assert.equal(result.arguments_valid,true);
    assert.equal(result.approval_applies,false);
  }
  data.after.tool.inputSchema.required=['period'];
  assert.equal(compareReview(data).arguments_valid,true);
  assert.equal(compareReview(data).approval_applies,false);
  data.arguments={};
  assert.equal(compareReview(data).arguments_valid,false);
  data.after.tool.inputSchema.$ref='local';
  assert.equal(compareReview(data).arguments_valid,null);
});
test('reporting preserves drift for enum order and nullable output, keeps material changes visible', t=>{
  const {sp}=setup(t);
  const after=structuredClone(tool);
  after.inputSchema.properties.period.enum.reverse();
  const verdict=(candidate)=>compareTools(sp,[candidate],toolHash)[0];
  const order=verdict(after);
  assert.equal(order.status,'DRIFT');
  assert.equal(order.representation[0].code,'RS_ENUM_ORDER');
  assert.equal(order.driftType,'NOTATION');
  after.inputSchema.required=['period'];
  assert.equal(verdict(after).driftType,'BREAKING');
  assert.equal(verdict(after).representation,undefined);
  const old={...tool,outputSchema:{type:'object',properties:{x:{type:['string','null']}}}};
  pinTool(sp,old,toolHash(old));
  const next=structuredClone(old);
  next.outputSchema.properties.x={anyOf:[{type:'string'},{type:'null'}]};
  const v=verdict(next);
  assert.equal(v.status,'DRIFT');
  assert.equal(v.driftType,'NOTATION');
  assert.equal(v.representation[0].code,'RS_NULLABLE_NOTATION');
  assert.ok(v.outputDelta.length);
  next.inputSchema.required=['period'];
  assert.equal(verdict(next).driftType,'BREAKING');
  next.outputSchema.properties.x.anyOf.pop();
  assert.equal(verdict(next).representation,undefined);
});
test('offline CLI reports advisories without failures and checks a summary against its exact window',t=>{
  const {cwd}=setup(t);
  const call=(...args)=>spawnSync(process.execPath,[cli,'review',...args],{cwd,encoding:'utf8'});
  const write=(name,data)=>writeFileSync(join(cwd,name),JSON.stringify(data)+'\n');
  write('sources.json',[{source:'fixture',tools:[{...tool,description:'Delete one'}]}]);
  const warning=call('catalog','sources.json');
  assert.equal(warning.status,0,warning.stderr);
  assert.equal(JSON.parse(warning.stdout).signals[0].code,'RS_READ_ONLY_CONFLICT');
  assert.doesNotMatch(warning.stdout,/Delete one/);
  write('events.jsonl',{kind:'review-signal',private:'synthetic test'});
  const result=call('summary','events.jsonl');
  assert.equal(result.status,0,result.stderr);
  assert.doesNotMatch(result.stdout,/synthetic test/);
  const report=JSON.parse(result.stdout);
  write('report.json',report);
  assert.equal(call('verify','report.json','events.jsonl').status,0);
  report.records++;
  write('report.json',report);
  assert.equal(call('verify','report.json','events.jsonl').status,1);
  assert.equal(call('summary','absent').status,2);
  const row=call('risk-sign','lab','summary','demo','write');
  assert.equal(row.status,0,row.stderr);
  write('record.json',JSON.parse(row.stdout));
  assert.equal(call('risk-check','lab','summary','demo','record.json').status,0);
  assert.equal(call('risk-check','lab','summary','other','record.json').status,1);
  assert.equal(verifyPinsFile(cwd).status,'ok');
});

test('mixed drift preserves annotations ahead of notation and retains stricter schema changes', t => {
  const { sp } = setup(t);
  const next = structuredClone(tool);
  next.annotations.readOnlyHint = false;
  next.description = 'Update one';
  next.outputSchema = { type: 'object' };
  const report = () => compareTools(sp, [next], toolHash)[0];
  const initial = report();
  assert.equal(initial.driftType, 'ANNOTATION');
  assert.equal(initial.annotationsChanged, true);
  assert.equal(initial.outputSchemaChanged, true);
  assert.equal(initial.descriptionReview.kind, 'REVIEW_REQUIRED');
  next.inputSchema.properties.period.enum.reverse();
  assert.equal(report().driftType, 'ANNOTATION');
  assert.equal(report().representation[0].code, 'RS_ENUM_ORDER');
  next.inputSchema.required = ['period'];
  assert.equal(report().driftType, 'BREAKING');
  assert.equal(report().annotationsChanged, true);
  assert.equal(report().representation, undefined);
});
