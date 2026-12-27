// Static launch contracts and isolated, synthetic environments. No Docker or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { members, profile } from './contract.mjs';
import { prepArgs, runArgs } from './run.mjs';
import { selected, recipe, mode, localOptions } from './profiles.mjs';

const all=members;
const get=id=>all.find(m=>m.id===id);
const grouped={
  offline_fixture:['A009','A014','A018','A020','A022','A025','A026','A027','A044','A066','A071','A076','A086','R001'],
  local_config:['A038','A049','A053','A064'],
  builtins_only:['A019']
};
const expected=Object.values(grouped).flat().sort();
const series=m=>m.kind==='https'?'streamable-http':m.kind==='npm'?'node:24-bookworm-slim':
  'python:'+(m.python||'3.12')+'-slim-bookworm';
const entry=m=>m.kind==='npm'?'/bundle/node_modules/'+m.name+'/bin.js':
  m.kind==='pypi'?'/bundle/site/bin/'+m.bin:'/bundle/entry';
const runtime=m=>runArgs(m,'offline','IMAGE',entry(m));
const values=(args,key)=>args.flatMap((x,i)=>x===key?[args[i+1]]:[]);

test('the 81 previously observed profile fingerprints stay intact',()=>{
  // SHA-256 of JSON.stringify([[id,last.profile], ...]) for successful IDs,
  // in sorted order, from the direct state in GitHub Actions run 52092136510.
  const baseline=members.filter(m=>!expected.includes(m.id) && m.id!=='A075');
  assert.equal(baseline.length,81);
  const pairs=baseline.map(m=>{
    assert.equal(recipe(m),null);
    assert.deepEqual(localOptions(m),[]);
    assert.equal(mode(m),m.kind==='https'?'public_http':'local_default');
    return [m.id,profile(m,series(m))];
  });
  assert.equal(createHash('sha256').update(JSON.stringify(pairs)).digest('hex'),
    '1b5b415c2ee67570e1306453cdca2bc0abb550edb531668146befd60c71ec472');
});

test('each fixture, built-in subset and local configuration has a separate profile',()=>{
  assert.deepEqual(selected,expected);
  assert.equal(members.length,100);
  assert.equal(get('R001').name,'edgartools');
  assert.equal(get('A075'),undefined);
  const profiles=new Set();
  for(const [type,ids] of Object.entries(grouped)) for(const id of ids) {
    const m=get(id), setup=recipe(m);
    assert.equal(mode(m),type);
    assert.equal(setup.mode,type);
    assert.ok(Number.isInteger(setup.revision) && setup.revision>0);
    const key=profile({...m,setup},series(m));
    assert.notEqual(key,profile(m,series(m)));
    assert.notEqual(key,profile({...m,setup:{...setup,revision:setup.revision+1}},series(m)));
    profiles.add(key);
  }
  assert.equal(profiles.size,expected.length);
  assert.deepEqual(members.filter(m=>m.kind==='https').map(m=>m.id),['A005','A006']);
  for(const id of expected) for(const kind of ['https','go'])
    assert.throws(()=>localOptions({...get(id),kind}),/Local profiles only/);
});

test('preparation has no fixture environment and the runtime is offline and read only',()=>{
  for(const m of all.filter(m=>m.kind!=='https')) {
    const prep=prepArgs(m,'offline','IMAGE'),run=runtime(m);
    const pre=prep.slice(0,prep.indexOf('IMAGE')),args=run.slice(0,run.indexOf('IMAGE'));
    assert.deepEqual(values(pre,'--env'),['HOME=/tmp']);
    assert.ok(!JSON.stringify(prep).includes('rugsnare-offline-fixture'));
    for(const flags of [pre,args]) {
      assert.ok(!flags.some(x=>x==='-e'||x.startsWith('--env-file')||x.startsWith('--env=')));
      assert.ok(!flags.some(x=>/docker\.sock|GITHUB_|GH_TOKEN|--privileged|--volumes-from/.test(x)));
      assert.ok(flags.includes('--cap-drop=ALL') && flags.includes('--security-opt=no-new-privileges'));
    }
    assert.deepEqual(args.filter(x=>x.startsWith('--network')),['--network=none']);
    assert.ok(args.includes('--read-only') && args.includes('--user=65534:65534'));
    assert.deepEqual(values(args,'--mount'),['type=volume,source=offline,target=/bundle,volume-nocopy,readonly']);
    const setup=recipe(m),fields=Object.entries(setup?.env??{}).map(([k,v])=>k+'='+v);
    assert.deepEqual(values(args,'--env'),['HOME=/tmp',...fields,...(m.kind==='pypi'?['PYTHONPATH=/bundle/site']:[])]);
    if(setup) {
      assert.equal(values(args,'--workdir').at(-1),'/work');
      assert.ok(values(args,'--tmpfs').some(x=>x.startsWith('/work:rw,nosuid,nodev,')));
      for(const value of Object.values(setup.env)) {
        if(value.includes('://')) assert.equal(new URL(value).hostname,'127.0.0.1');
      }
    }
  }
});

test('synthetic parent variables cannot change the approved local environment',()=>{
  // Use only a synthetic child environment. Never inspect the caller's credentials.
  const names=new Set(expected.flatMap(id=>Object.keys(recipe(get(id)).env)));
  const env=Object.fromEntries([...names,'GITHUB_TOKEN','GH_TOKEN','HOME','PYTHONPATH'].map(k=>[k,'parent-sentinel']));
  const moduleUrl=new URL('./profiles.mjs',import.meta.url).href;
  const program='import {recipe} from '+JSON.stringify(moduleUrl)+';\n'+
    'const members='+JSON.stringify(all)+';\n'+
    'process.stdout.write(JSON.stringify(members.map(recipe)));';
  const child=spawnSync(process.execPath,['--input-type=module','-e',program],{env,encoding:'utf8'});
  assert.equal(child.status,0);
  assert.ok(!child.stdout.includes('parent-sentinel'));
  assert.deepEqual(JSON.parse(child.stdout),all.map(recipe));
});

test('approved parser options are confined to offline launches',()=>{
  const apify=get('A019'),supabase=get('A025'),brave=get('A086');
  assert.equal(apify.args[0],'--tools');
  assert.equal(apify.args.length,2);
  assert.match(apify.args[1],/^[a-z-]+(?:,[a-z-]+)*$/);
  assert.deepEqual(supabase.args,['--api-url','http://127.0.0.1:4010']);
  assert.deepEqual(brave.args,['--transport','stdio']);
  for(const m of [apify,supabase,brave]) {
    const run=runtime(m),prep=prepArgs(m,'offline','IMAGE');
    assert.deepEqual(run.slice(-m.args.length),m.args);
    assert.ok(run.includes('--network=none'));
    for(const flag of m.args) assert.ok(!prep.includes(flag));
  }
  assert.equal(recipe(get('R001')).env.EDGAR_IDENTITY,'Offline Fixture offline@example.invalid');
  assert.equal(recipe(get('A053')).env.TARGET_REPO_PATH,'/work');
  assert.equal(recipe(get('A053')).env.GRAPH_BACKEND,'sqlite');
  const coco=get('A064');
  assert.equal(coco.bin,'cocoindex-code');
  assert.deepEqual(coco.args,['serve']);
  assert.equal(recipe(coco).env.COCOINDEX_CODE_ROOT_PATH,'/work');
  assert.ok(runtime(coco).some(x=>x.includes('global_settings.yml') && x.includes('ollama/nomic-embed-text')));
});
