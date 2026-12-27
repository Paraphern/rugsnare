import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const cli=fileURLToPath(new URL('./summarize.mjs',import.meta.url));
const seed='2026-12-27',next='2026-12-28';
const hex=n=>String(n).padStart(64,'0');
function fixture(t,day=seed,mutate=null,previous=null) {
  const root=mkdtempSync(join(tmpdir(),'direct-merge-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'parts'));
  const parts=Array.from({length:8},()=>[]);
  for(let i=0;i<100;i++) {
    const row={id:i===74?'R001':'A'+String(i+1).padStart(3,'0'),status:'ok',at:day+'T01:00:00Z',
      profile:hex(1),protocol:'2025-06-18',version:'1.0.0',tools:[
        {nameHash:hex(1),toolHash:hex(2),descriptionHash:hex(3),inputHash:hex(4),
         outputHash:hex(5),annotationsHash:hex(6)}]};
    parts[i%8].push(row);
  }
  mutate?.(parts);
  parts.forEach((v,i)=>writeFileSync(join(root,'parts','part-'+i+'.json'),JSON.stringify(v.reverse())));
  if(previous!==null) {
    mkdirSync(join(root,'previous'));
    writeFileSync(join(root,'previous/latest.json'),JSON.stringify(previous));
  }
  return {root,load:n=>JSON.parse(readFileSync(join(root,'direct',n+'.json'),'utf8')),
    exec:(extra={})=>spawnSync(process.execPath,[cli],{cwd:root,env:{
      GITHUB_STEP_SUMMARY:join(root,'summary.md'),...extra},encoding:'utf8'})};
}
const fail=r=>({id:r.id,at:r.at,status:'error',reason:'timeout'});
test('merge shuffled parts and produce only sorted sanitized rows',t=>{
  const f=fixture(t,seed,p=>p[0][0]=fail(p[0][0]));
  const a=f.exec();
  assert.equal(a.status,0);
  assert.match(a.stdout,/^RS_SUMMARY /);
  const lines=a.stdout.trim().split('\n');
  assert.equal(lines.length,101);
  assert.match(lines[1],/^RS_ROW A001 /);
  assert.match(lines[100],/^RS_ROW A100 /);
  const r=f.load('report');
  assert.equal(r.summary.runOk,99);
  assert.equal(r.rows[0].reason,'timeout');
  assert.equal(r.rows[0].count,null);
  assert.equal(r.rows[1].drift,null);
  assert.equal(r.digest,f.load('latest').digest);
  assert.match(readFileSync(join(f.root,'summary.md'),'utf8'),/99\/100/);
  assert.equal(readFileSync(join(f.root,'direct/report.csv'),'utf8').trim().split('\r\n').length,101);
  assert.equal(existsSync(join(f.root,'direct/empty')),false);
});
test('second day records equal-size drift and annotation-only change separately',t=>{
  const f=fixture(t);
  assert.equal(f.exec().status,0);
  const g=fixture(t,next,p=>{
    p[0][0].tools[0].outputHash=hex(7);
    p[1][0].tools[0].annotationsHash=hex(7);
    p[2][0]=fail(p[2][0]);
  },f.load('latest'));
  assert.equal(g.exec().status,0);
  const r=g.load('report');
  assert.equal(r.summary.sameSizeDrift,1);
  assert.equal(r.rows[0].output,1);
  assert.equal(r.rows[1].drift,false);
  assert.equal(r.rows[1].annotations,1);
  assert.equal(r.rows[2].lastSuccess,seed+'T01:00:00Z');
  assert.equal(r.rows[2].count,null);
});
test('all-error retry writes empty sentinel even when earlier daily samples survive',t=>{
  const a=fixture(t);
  assert.equal(a.exec().status,0);
  const b=fixture(t,seed,p=>p.forEach(part=>part.forEach((r,i)=>{
    part[i]={...fail(r),at:seed+'T02:00:00Z'};
  })),a.load('latest'));
  assert.equal(b.exec().status,0);
  assert.ok(existsSync(join(b.root,'direct/empty')));
  const r=b.load('report');
  assert.equal(r.summary.runOk,0);
  assert.equal(r.summary.ok,100);
  assert.equal(r.rows[0].attemptReason,'timeout');
  assert.equal(r.rows[0].reason,null);
});
test('invalid part, duplicate, swapped, untrusted fields and UTC mismatch fail closed',t=>{
  for(const mutate of [
    p=>p[0].pop(),p=>p[0][0]=p[0][1],
    p=>{[p[0][0],p[1][0]]=[p[1][0],p[0][0]]},
    p=>p[4][1].unsafe='::warning::Do not print this',
    p=>p[6][0].at=next+'T00:01:00Z'
  ]) {
    const f=fixture(t,seed,mutate);
    const r=f.exec();
    assert.equal(r.status,1);
    assert.equal(r.stdout,'');
    assert.doesNotMatch(r.stderr,/warning/);
    assert.ok(!existsSync(join(f.root,'direct')));
  }
});
test('required part, trusted date and previous checksum are enforced',t=>{
  const f=fixture(t);
  unlinkSync(join(f.root,'parts/part-5.json'));
  assert.equal(f.exec().status,1);
  assert.equal(fixture(t).exec({RS_DAY:next}).status,1);
  const a=fixture(t);
  assert.equal(a.exec().status,0);
  const prior=a.load('latest');
  prior.summary.ok=0;
  assert.equal(fixture(t,next,null,prior).exec().status,1);
});
