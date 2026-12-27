// Standalone synthetic fixtures. No network, containers or package execution.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const day='2026-12-27', stamp=day+'T01:02:00.000Z', later=day+'T01:02:01.000Z';
const hex=c=>c.repeat(64);
const tool=name=>({nameHash:hex(name),descriptionHash:hex('1'),inputHash:hex('2'),
  outputHash:hex('3'),annotationsHash:hex('4'),toolHash:hex('5')});
const fail=(id,at)=>({id,at,status:'error',reason:'resolution_failed'});

function fixture(t) {
  const cwd=mkdtempSync(join(tmpdir(),'rugsnare-controls-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  mkdirSync(join(cwd,'parts'));
  const primary=Array.from({length:100},(_,i)=>({id:i===74?'R001':'A'+String(i+1).padStart(3,'0'),status:'ok',
    at:stamp,version:'1.0',protocol:'2025-06-18',profile:hex('a'),tools:[tool('b'),tool('c')]}));
  const controls=structuredClone(primary).map(r=>({...r,at:later,tools:r.tools.reverse()}));
  const write=(file,value)=>writeFileSync(join(cwd,file),JSON.stringify(value));
  const read=file=>JSON.parse(readFileSync(join(cwd,file),'utf8'));
  const run=(cmd='controls')=>spawnSync(process.execPath,[fileURLToPath(new URL('./'+cmd+'.mjs',import.meta.url))],
    {cwd,encoding:'utf8',env:{RS_DAY:day}});
  function prepare() {
    for(let i=0;i<8;i++) {
      write('parts/part-'+i+'.json',primary.filter((_,k)=>k%8===i));
      write('parts/control-'+i+'.json',controls.filter((_,k)=>k%8===i && k!==4 && k!==5));
    }
    const result=run('summarize');
    assert.equal(result.status,0,result.stderr);
  }
  function verify() {
    const before=['direct/latest.json','direct/report.json','direct/report.csv'].map(f=>readFileSync(join(cwd,f),'utf8'));
    const result=run();
    assert.equal(result.status,0,result.stderr);
    const out=read('direct/controls.json');
    assert.deepEqual(JSON.parse(result.stdout.trim().replace(/^RS_CONTROLS /,'')),out.summary);
    assert.equal(out.digest,read('direct/report.json').digest);
    assert.deepEqual(['direct/latest.json','direct/report.json','direct/report.csv'].map(f=>readFileSync(join(cwd,f),'utf8')),before);
    return out;
  }
  function rejects() {
    const result=run();
    assert.notEqual(result.status,0);
    assert.equal(result.stdout,'');
    assert.doesNotMatch(result.stderr,/unsafe_message/);
    assert.equal(existsSync(join(cwd,'direct/controls.json')),false);
  }
  return {primary,controls,cwd,write,read,prepare,run,verify,rejects};
}

test('98 local controls exclude hosted profiles and preserve daily files',t=>{
  const f=fixture(t);
  f.prepare();
  const out=f.verify();
  assert.equal(out.rows.length,98);
  assert.equal(new Set(out.rows.map(r=>r.id)).size,98);
  assert.ok(out.rows.every(r=>!['A005','A006'].includes(r.id)));
  assert.equal(out.summary.stable,98);
  assert.equal(out.summary.matched,98);
  assert.deepEqual(out.summary.counts,{identical:98});
  assert.equal(Object.values(out.summary.byMode).reduce((n,x)=>n+x.total,0),98);
  assert.equal(out.rows[0].primaryCount,2);
  assert.equal(out.rows[0].controlAt,later);
  assert.deepEqual(out.rows[0].fieldsChanged,[]);
  assert.doesNotMatch(JSON.stringify(out),/no_control/);
});

test('separate catalog instability, auxiliary variation, setup, versions and failures',t=>{
  const f=fixture(t);
  f.controls[0].tools[0].inputHash=hex('d');
  f.controls[1].tools[1].annotationsHash=hex('f');
  f.controls[2].profile=hex('9');
  f.controls[3].version='1.1';
  f.primary[6]=fail('A007',stamp);
  f.controls[6]=fail('A007',stamp);
  f.primary[7]=fail('A008',stamp);
  f.controls[8]=fail('A009',later);
  f.prepare();
  const {rows,summary}=f.verify();
  assert.deepEqual(summary.counts,{unstable_catalog:1,auxiliary_only:1,different_setup:1,
    release_same_catalog:1,both_failed:1,recovered:1,lost_on_retry:1,identical:91});
  assert.equal(summary.matched,93);
  assert.equal(summary.stable,92);
  assert.equal(summary.unstable,1);
  assert.equal(rows[0].fieldsChanged[0].nameHash,hex('c'));
  assert.equal(rows[4].controlCount,null);
  assert.equal(rows[5].primaryCount,null);
  assert.equal(rows[6].controlStatus,'error');
  assert.equal(summary.byMode[rows[6].mode].counts.lost_on_retry,1);
});

test('reject incorrect membership, partial files, foreign days and untrusted fields',t=>{
  const f=fixture(t);
  f.prepare();
  const path='parts/control-0.json', part=f.read(path);
  const variants=[
    {id:'A005'}, {id:part[1].id}, {id:'A002'}, {at:stamp},
    {at:'2026-12-26T14:00:00Z'}, {at:'2026-12-28T00:00:00Z'},
    {tools:[]}, {tools:[tool('d'),tool('d')]}, {freeText:'unsafe_message'},
    {tools:[{...tool('c'),inputHash:'unsafe_message'}]}
  ];
  for(const delta of variants) {
    f.write(path,[{...part[0],...delta},...part.slice(1)]);
    f.rejects();
  }
  f.write(path,part.slice(1));
  f.rejects();
  rmSync(join(f.cwd,path));
  f.rejects();
});

test('daily retry compares the actual attempt and checks the report binding',t=>{
  const f=fixture(t);
  f.prepare();
  const report=f.read('direct/report.json');
  report.rows[0].attemptAt=later;
  f.write('direct/report.json',report);
  f.rejects();
  report.rows[0].attemptAt=stamp;
  report.digest='unsafe_message';
  f.write('direct/report.json',report);
  f.rejects();
  f.write('previous.json',f.read('direct/latest.json'));
  mkdirSync(join(f.cwd,'previous'));
  f.write('previous/latest.json',f.read('previous.json'));
  rmSync(join(f.cwd,'direct'),{recursive:true});
  f.primary[0]=fail('A001',day+'T01:02:00.500Z');
  f.prepare();
  assert.equal(f.read('direct/report.json').rows[0].status,'ok');
  assert.equal(f.verify().rows[0].kind,'recovered');
});
