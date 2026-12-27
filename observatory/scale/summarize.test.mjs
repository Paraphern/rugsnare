import test from 'node:test';
import assert from 'node:assert/strict';
import {launch,roster,keyFor,profileFor,validate} from './collect.mjs';
import {runArgs,prepArgs} from '../run.mjs';
import {bind,enrich,timeline,coverage} from './summarize.mjs';
import {aggregate,report} from './history.mjs';

const members=roster();
const day='2026-12-27';
function demo(){
  const parts=[],releases=[];
  for(const m of members){
    const t='a'.repeat(64),at=day+'T02:19:00.000Z';
    const primary={id:m.sample,at,version:'1.0',protocol:'2025-06-18',profile:profileFor(m),status:'ok',
      tools:[{nameHash:t,toolHash:t,descriptionHash:t,inputHash:t,outputHash:t,annotationsHash:t}]};
    parts.push({key:keyFor(m),primary,control:{...primary,at:day+'T02:19:01.000Z'}});
    releases.push({id:m.sample,at,source:m.kind,version:'1.0',fingerprint:t,status:'ok'});
  }
  return {parts,releases};
}
test('900 fixed local profiles use confined launchers and no environment recipes',()=>{
  for(const m of members){
    const x=launch(m), prep=prepArgs(x,'x','img');
    assert(!prep.includes('--privileged'));
    const entry=x.kind==='npm'?'/bundle/node_modules/'+x.name+'/m.js':'/bundle/site/bin/'+x.bin;
    const run=runArgs(x,'x','img',entry);
    for(const arg of ['--read-only','--network=none','--user=65534:65534','--cap-drop=ALL','--security-opt=no-new-privileges'])assert(run.includes(arg));
    assert(run.filter(x=>x==='--env').length===(m.kind==='npm'?1:2));
  }
  for(const patch of [{args:['--remote']},{sample:'A075'},{name:'../oops'},{kind:'https'},{bin:'a/b'},
    {repo:members[1].repo},{sample:members[1].sample},{id:'A001'},{name:members[1].name}]){
    assert.throws(()=>validate([{...members[0],...patch},...members.slice(1)]));
  }
});
test('shard keys, order independence, protocol fingerprints and release records are checked',()=>{
  const {parts,releases}=demo();
  const {rows}=bind(members,parts.toReversed(),releases,day);
  assert.deepEqual(rows.map(x=>x.id),members.map(x=>x.id));
  const bad={...parts[0],key:'0'.repeat(64)};
  assert.throws(()=>bind(members,[bad,...parts.slice(1)],releases,day));
  assert.throws(()=>bind(members,[parts[1],...parts.slice(1)],releases,day));
  assert.throws(()=>bind(members,parts,releases,day,true));
  assert.throws(()=>bind(members,parts,releases,'2026-12-28'));
  parts[1].primary.profile='b'.repeat(64);
  assert.throws(()=>bind(members,parts,releases,day));
});
test('same-day retries preserve the chain and emit a single date, no comparison',()=>{
  const {parts,releases}=demo();
  const {rows,controls,releaseRows}=bind(members,parts,releases,day);
  const state=aggregate(null,rows,day), summary=report(state,members,rows,controls);
  enrich(summary,state,releaseRows,[]);
  const lines=timeline([],null,summary,state,'r');
  assert.equal(summary.diagnostics.no_pair,900);
  assert.equal(coverage(summary.rows).trim().split('\n').length,901);
  assert.deepEqual(timeline(lines,state,summary,state,'r'),lines);
  assert.throws(()=>timeline(lines,state,summary,state,'s'));
  lines[0].rows[0][1]='error';
  assert.throws(()=>timeline(lines,state,summary,state,'r'));
});
