import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { logOrigin } from './origin.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { members, profile, Failure, hosted, list } from './contract.mjs';

import { recipe, localOptions, pythonCommand } from './profiles.mjs';
const exec = promisify(execFile);
const docker = async (args,timeout=30000) => (await exec('docker',args,
  {timeout,killSignal:'SIGKILL',maxBuffer:1024*1024})).stdout.trim();
const images = new Map();
const series = m => m.kind==='npm' ? 'node:24-bookworm-slim' :
  'python:'+(m.python || '3.12')+'-slim-bookworm';
function image(tag) {
  if (!images.has(tag)) images.set(tag,(async()=>{
    try {
      await docker(['pull','--quiet',tag],120000);
      const ref=await docker(['image','inspect','--format','{{.Id}}',tag]);
      if (!/^sha256:[a-f0-9]{64}$/.test(ref)) throw Error();
      console.log('RS_IMAGE',tag,ref);
      return ref;
    } catch { throw new Failure('image_unavailable'); }
  })());
  return images.get(tag);
}
const common = ['run','--rm','--pull=never','--cap-drop=ALL','--security-opt=no-new-privileges',
  '--read-only','--pids-limit=128','--cpus=1','--log-driver=none','--env','HOME=/tmp','--workdir','/tmp'];
const volume = name => 'type=volume,source='+name+',target=/bundle,volume-nocopy';
export function prepArgs(m, key, ref) {
  const script=m.kind==='npm'?'prepare.mjs':m.kind==='pypi'?'prepare.py':'go_fetch.py';
  const file=fileURLToPath(new URL(script,import.meta.url));
  const command=m.kind==='npm' ? ['node','/opt/'+script,m.name,m.bin ?? ''] :
    m.kind==='pypi' ? ['python','-I','/opt/'+script,m.name,m.bin] :
      ['python','-I','-c',"import json,subprocess,sys;subprocess.run([sys.executable,'-I','/opt/go_fetch.py',sys.argv[1]],check=True);print(json.dumps(dict(version=open('/bundle/version.txt').read().strip(),entry='/bundle/entry')))",m.id];
  return [...common,'--name',key+'-prep',m.id==='A049'?'--memory=4500m':'--memory=2500m','--tmpfs','/tmp:rw,nosuid,nodev,size=1900m',
    '--mount',volume(key),'--mount','type=bind,source='+file+',target=/opt/'+script+',readonly',ref,...command];
}
export function runArgs(m,key,ref,entry) {
  const py=m.kind==='pypi';
  if (!/^\/bundle\/[A-Za-z0-9_.@+/-]{1,700}$/.test(entry) || entry.split('/').includes('..') ||
      (py && entry !== '/bundle/site/bin/'+m.bin) || (m.kind==='go' && entry !== '/bundle/entry') ||
      (m.kind==='npm' && !entry.startsWith('/bundle/node_modules/'+m.name+'/')))
    throw new Failure('entry_missing');
  const command=py?pythonCommand(m,entry):m.kind==='npm'?['node',entry]:[entry];
  return [...common,'--name',key+'-run','-i','--network=none','--user=65534:65534','--memory=1g',
    '--tmpfs','/tmp:rw,nosuid,nodev,size=256m','--mount',volume(key)+',readonly',
    ...localOptions(m),
    ...(py ? ['--env','PYTHONPATH=/bundle/site'] : []),ref,...command,...m.args];
}

// Coarse diagnostic hints only. These strings come from untrusted programs.
// Never retain diagnostics, extract an assignment, or display process output.
function exitHint(s) {
  if (/module_not_found|ModuleNotFoundError|ImportError|cannot find module|cannot open shared object file|missing native binding|cannot load native/i.test(s)) return 'dependency_hint';
  if (/read-only file system|\bEROFS\b|\bEACCES\b|permission denied/i.test(s)) return 'filesystem_hint';
  if (/ENETUNREACH|EAI_AGAIN|name resolution|network is unreachable|ECONNREFUSED|ENOTFOUND/i.test(s)) return 'network_hint';
  if (/api[ _-]?key|access[ _-]?token|auth[ _-]?token|requires authentication|credentials|not logged in|please log in|client[ _-]?secret|_TOKEN\b|authentication required/i.test(s)) return 'authentication_hint';
  if (/usage:|unknown command|invalid argument|no such option/i.test(s)) return 'launch_hint';
  if (/missing (?:required )?(?:config|environment)|environment variable|not configured|configuration error/i.test(s)) return 'configuration_hint';
  return 'start_exit';
}

// A single in-flight request. No server-to-client operations, no tool invocation.
// Do not forward process output to CI logs or turn package errors into a catalog.
export async function stdio(child,ms=25000,onCatalog) {
  let buffer='',size=0,pending=null,fatal;
  let hint='';
  const sample=s=>{if(hint.length<65536) hint+=s.slice(0,65536-hint.length);};
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data',sample);
  const fail=reason=>{
    if (fatal) return;
    fatal=new Failure(reason);
    if (pending) {pending.reject(fatal);pending=null;}
    child.kill('SIGKILL');
  };
  const timer=setTimeout(()=>fail('listing_timeout'),ms);
  child.once('error',()=>fail('start_failed'));
  child.stdin.on('error',()=>fail('start_exit'));
  child.once('close',()=>{ if (!fatal) fail(exitHint(hint)); });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',chunk=>{
    size+=Buffer.byteLength(chunk);
    if (size>16*1024*1024) return fail('catalog_limit');
    buffer+=chunk;
    for(let n; (n=buffer.indexOf('\n'))>=0;) {
      const line=buffer.slice(0,n);
      buffer=buffer.slice(n+1);
      if (!pending) continue;
      let response;
      try { response=JSON.parse(line); } catch { sample(line);continue; }
      if(response?.jsonrpc==='2.0' && response.id===pending.id && !response.method) {
        pending.resolve(response);
        pending=null;
      }
    }
  });
  try {
    return await list(message=>new Promise((resolve,reject)=>{
      if (fatal) return reject(fatal);
      if (message.id !== undefined) pending={id:message.id,resolve,reject};
      child.stdin.write(JSON.stringify(message)+'\n');
      if (message.id===undefined) resolve();
    }),onCatalog);
  } finally {clearTimeout(timer);child.stdin.destroy();child.kill('SIGKILL');}
}
async function local(m,withControl,onCatalog) {
  const tag=series(m),ref=await image(tag),key='rs-'+randomUUID();
  await docker(['volume','create',key]);
  try {
    let bundle;
    try {
      bundle=JSON.parse(await docker(prepArgs(m,key,ref),m.id==='A049'?280000:m.kind==='pypi'?195000:165000));
    } catch(e) {
      throw new Failure(e.code===13?'dependency_pin':e.code===14?'dependency_source':e.code===15?'dependency_install':e.code===12?'entry_missing':e.killed?'resolution_timeout':'resolution_failed');
    }
    const {version,entry}=bundle;
    if (typeof version!=='string' || !/^[A-Za-z0-9_.+:-]{1,128}$/.test(version))
      throw new Failure('invalid_version');
    // A restart uses a fresh container and empty tmpfs on the exact same
    // read-only volume and image. No second registry fetch or HTTP client.
    const launch=async label=>{
      const instance=key+'-'+label;
      const args=runArgs(m,key,ref,entry);
      args[args.indexOf('--name')+1]=instance;
      try {
        const child=spawn('docker',args,{stdio:['pipe','pipe','pipe']});
        const data=await stdio(child,undefined,label==='run'?onCatalog:undefined);
        return {id:m.id,at:new Date().toISOString(),status:'ok',version,
          profile:profile(recipe(m)?{...m,setup:recipe(m)}:m,tag),...data};
      }catch(e){return failure(m,e);}
      finally {await docker(['rm','-f',instance]).catch(()=>{});}
    };
    const primary=await launch('run');
    const control=withControl?await launch('control'):null;
    if (bundle.origin) logOrigin(m,ref,key,bundle.origin,primary,control);
    return {primary,control};
  } finally {
    await docker(['rm','-f',key+'-prep']).catch(()=>{});
    await docker(['volume','rm','-f',key]).catch(()=>{});
  }
}
function failure(m,e) {
  return {id:m.id,at:new Date().toISOString(),status:'error',reason:e instanceof Failure?e.message:'runner_error'};
}
export async function collectPair(m,withControl=true,onCatalog) {
  let primary,control=null;
  try {
    if (m.kind==='https') {
      const data=await hosted(m);
      primary={id:m.id,at:new Date().toISOString(),status:'ok',version:'hosted',
        profile:profile(m,'streamable-http'),...data};
    } else ({primary,control}=await local(m,withControl,onCatalog));
  } catch(e) {
    primary=failure(m,e);
    if (withControl && m.kind!=='https') control={...primary,reason:'preparation_unavailable'};
  }
  console.log('RS_ATTEMPT',m.id,primary.status,primary.reason??primary.tools.length);
  return {primary,control};
}
export async function observe(m) {return (await collectPair(m,false)).primary;}
async function main(index) {
  if (!/^[0-7]$/.test(index) || members.length!==100) throw Error('Expected fixed shard 0 through 7');
  const selected=members.filter((_,i)=>i%8===Number(index)), rows=[];
  for(let i=0;i<selected.length;i+=2)
    rows.push(...await Promise.all(selected.slice(i,i+2).map(m=>collectPair(m))));
  mkdirSync('out',{recursive:true});
  writeFileSync('out/control-'+index+'.json',JSON.stringify(rows.map(r=>r.control).filter(Boolean))+'\n');
  writeFileSync('out/part-'+index+'.json',JSON.stringify(rows.map(r=>r.primary))+'\n');
}
if (process.argv[1]===fileURLToPath(import.meta.url)) await main(process.argv[2]);
