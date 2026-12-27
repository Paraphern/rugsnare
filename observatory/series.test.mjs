import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const roster=JSON.parse(readFileSync(new URL('./members.json',import.meta.url)));
const day='2026-12-27',next='2026-12-28';
const noMeta=({id,source,at})=>({id,source,at,status:'error',reason:'metadata_unavailable'});
const noCatalog=({id,at})=>({id,at,status:'error',reason:'timeout'});
function run(t,date,prior,mutate,fail=false) {
  const cwd=mkdtempSync(join(tmpdir(),'series-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const read=f=>readFileSync(join(cwd,f),'utf8');
  const save=(f,v)=>writeFileSync(join(cwd,f),typeof v==='string'?v:JSON.stringify(v));
  const exec=file=>spawnSync(process.execPath,[fileURLToPath(new URL(file,import.meta.url))],
    {cwd,env:{GITHUB_STEP_SUMMARY:join(cwd,'step.md')},encoding:'utf8'});
  mkdirSync(join(cwd,'parts'));
  if(prior) {
    mkdirSync(join(cwd,'previous'));
    save('previous/latest.json',prior.latest);
    if(prior.series)save('previous/series.jsonl',prior.series);
  }
  const at=date+(prior?.latest.day===date?'T02:00:00Z':'T01:00:00Z');
  const direct=roster.map(({id})=>({id,at,status:'ok',version:'1.0',protocol:'2025-06-18',
    profile:'d'.repeat(64),tools:[]}));
  const releases=roster.map(({id,kind})=>kind==='https'?null:
    {id,at,status:'ok',version:'1.0',source:kind,fingerprint:'a'.repeat(64)});
  mutate?.(direct,releases);
  for(let i=0;i<8;i++) {
    save('parts/part-'+i+'.json',direct.filter((_,k)=>k%8===i));
    save('parts/releases-'+i+'.json',releases.filter((r,k)=>r&&k%8===i).reverse());
  }
  assert.equal(exec('./summarize.mjs').status,0);
  const x=exec('./series.mjs');
  if(fail) {
    assert.equal(x.status,1);
    assert.equal(x.stdout,'');
    assert.doesNotMatch(x.stderr,/warning/);
    assert.equal(existsSync(join(cwd,'direct/series.jsonl')),false);
    return;
  }
  assert.equal(x.status,0,x.stderr);
  const lines=x.stdout.trim().split('\n');
  assert.equal(lines.length,101);
  assert.match(lines[0],/^RS_COVERAGE /);
  const info=JSON.parse(lines[0].split(' ')[1]);
  const metadata=lines.slice(1).map((l,i)=>{
    const [tag,id,body]=l.split(' ');
    assert.equal(tag,'RS_RELEASE'); assert.equal(id,roster[i].id); return JSON.parse(body);
  });
  const series=read('direct/series.jsonl');
  return {latest:JSON.parse(read('direct/latest.json')),info,metadata,series,
    days:series.trim().split('\n').map(s=>JSON.parse(s)),
    csv:read('direct/coverage.csv'),summary:read('step.md')};
}
test('online catalogs and primary releases have separate denominators',t=>{
  const a=run(t,day,null,(d,r)=>{
    d[0]=noCatalog(d[0]); r[1]=noMeta(r[1]); r[2].version='1.1';
  });
  assert.equal(a.info.releaseOk,97);
  assert.equal(a.info.metadataOnly,1);
  assert.equal(a.info.directOk,99);
  assert.equal(a.info.mismatches,1);
  assert.equal(a.days[0].rows[0].count,null);
  assert.equal(a.days[0].rows[1].count,0);
  assert.equal(a.metadata[4].releaseStatus,'not_applicable');
  assert.equal(a.metadata[2].versionMismatch,true);
  assert.equal(a.csv.trim().split('\r\n').length,101);
  assert.match(a.csv,/@modelcontextprotocol\/server-filesystem/);
  assert.match(a.summary,/timeout/);
});
test('failed retries keep first successes and merge recovery into one day',t=>{
  const a=run(t,day,null,(d,r)=>{ d[0]=noCatalog(d[0]); r[0]=noMeta(r[0]); });
  const b=run(t,day,a,(d,r)=>{d[1]=noCatalog(d[1]);r[1]=noMeta(r[1]);r[2].version='2';});
  assert.equal(b.days.length,1);
  assert.equal(b.info.directOk,100);
  assert.equal(b.info.releaseOk,98);
  assert.equal(b.metadata[2].releaseVersion,'1.0');
  assert.equal(b.metadata[0].releaseChanged,null);
});
test('direct and release comparisons can span missing days',t=>{
  const a=run(t,day);
  const b=run(t,next,a,(d,r)=>{ d[0]=noCatalog(d[0]);r[0]=noMeta(r[0]); });
  const c=run(t,'2026-12-29',b,(d,r)=>{r[0].fingerprint='b'.repeat(64);});
  assert.equal(c.days.length,3);
  assert.equal(c.days[2].rows[0].gapDays,1);
  assert.equal(c.metadata[0].releaseGapDays,1);
  assert.equal(c.metadata[0].releaseChanged,true);
  assert.equal(c.metadata[0].releaseVersionChanged,false);
  assert.equal(c.info.releaseChanges,1);
});
test('pilot without series is retained without inventing releases',t=>{
  const a=run(t,day);
  const b=run(t,next,{latest:a.latest});
  assert.equal(b.days.length,2);
  assert.equal(b.days[0].rows[0].release,null);
  assert.equal(b.metadata[0].releaseChanged,null);
});
test('corrupt history, raw fields, swapped identities and invalid error dates are rejected',t=>{
  const a=run(t,day);
  run(t,next,{...a,series:a.series.replace('1.0','2.0')},null,true);
  for(const mutate of [
    (d,r)=>r[0].unsafe='::warning::',
    (d,r)=>r[0]=r[8],
    (d,r)=>r[0]=null,
    (d,r)=>r[0]={...noMeta(r[0]),at:day+'T05:00:00Z'},
    (d,r)=>r[0]={...noMeta(r[0]),source:'go'},
    (d,r)=>r[0].fingerprint='broken'
  ]) run(t,next,null,mutate,true);
});
test('rolling series keeps 365 latest distinct UTC days and rejects broken links',async()=>{
  const {appendDay}=await import('./series.mjs');
  let entries=[];
  for(let i=0;i<366;i++) entries=appendDay(entries,{
    day:new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10),
    previousDigest:entries.at(-1)?.digest??null,digest:String(i).padStart(64,'0')
  });
  assert.equal(entries.length,365);
  assert.equal(entries[0].day,'2025-01-02');
  assert.equal(entries.at(-1).day,'2026-01-01');
  assert.throws(()=>appendDay(entries,{day:'2026-01-01',previousDigest:entries.at(-1).digest}));
  assert.throws(()=>appendDay(entries,{day:'2026-01-02',previousDigest:entries[0].digest}));
});
