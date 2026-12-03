import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { surfaceHash, toolHash } from '../../product/src/hash.js';
import { compareExamples } from '../../product/src/impact.js';

const temp = await mkdtemp(join(tmpdir(), 'rugsnare-contracts-'));
const revisions = {
  codemode: ['lagz0ne/codemode', 'e775d9e43d37d489723c09e66af60e62cbd00002', '492edd7543d0cc2b358acb4d1fdc2b1e61346af9'],
  servicex: ['maniaclab/servicex-mcp', 'd0cd6efbd68741d3936cacff95265529f0157684', 'dc600223bb7e0fdd7b4f95890b5f18458605c6b8'],
  lightdash: ['lightdash/lightdash', '9a7af77aff6819ecc06208db0bb46fd49e03c3b3', '6bbd0c3e6673b395cfb8fe66623367c3d97ebba8'],
  amadeus: ['microsoft/vscode', '661626d0e72f97806550790a98fb87116c9db825'],
};
async function source(repo, sha, file) {
  const url = 'https://raw.githubusercontent.com/' + [repo, sha, file].join('/');
  return execFileSync('curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '3', '--max-time', '60', url], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}
async function codemode(repo, ...shas) {
  const inputSchema = {type:'object', required:['rows'], properties:{rows:{type:'array',items:{type:'object',required:['priority'],properties:{priority:{type:'string',enum:['low','high']}}}}}};
  const tool = {name:'probe', description:'Local schema fixture', inputSchema};
  const server = http.createServer(async (req,res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const {id,method} = JSON.parse(body);
    if (id === undefined) { res.writeHead(202).end(); return; }
    const result = method === 'tools/list' ? {tools:[tool]} : {protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}};
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',id,result}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const name = 'mcp__fixture__probe';
  const snapshots = [];
  try {
    for (const sha of shas) {
      const file = join(temp,sha+'.mjs');
      await writeFile(file,stripTypeScriptTypes(await source(repo,sha,'src/mcp.ts'),{mode:'transform'}));
      const {McpHub} = await import(pathToFileURL(file));
      const hub = new McpHub(temp,{fixture:{url:'http://127.0.0.1:'+server.address().port}});
      try {
        const d = await hub.describe(name);
        assert.equal(d.description,tool.description);
        assert.ok((await hub.describe('mcp__fixture__missing')).error);
        snapshots.push({tools:[d]});
      } finally { hub.close(); }
    }
  } finally { await new Promise(resolve=>server.close(resolve)); }
  assert.equal(snapshots[0].tools[0].inputSchema,undefined);
  assert.deepEqual(snapshots[1].tools[0].inputSchema,inputSchema);
  const examples = [{id:'allowed',arguments:{rows:[{priority:'high'}]}},{id:'missing nested key',arguments:{rows:[{}]}},{id:'outside enum',arguments:{rows:[{priority:'urgent'}]}},{id:'wrong container',arguments:{rows:'high'}}].map(e=>({...e,tool:name}));
  const results = compareExamples(...snapshots,examples);
  console.table(results);
  assert.deepEqual(results.map(r=>[r.previous,r.current]),['accepted','rejected','rejected','rejected'].map(v=>['unknown',v]));
}
async function lightdash(repo,...shas) {
  const [before,after] = await Promise.all(shas.map(async sha=>JSON.parse(await source(repo,sha,'packages/common/src/schemas/json/mcp-tools-1.0.json')).tools));
  const pins = new Map(before.map(t=>[t.name,toolHash(t)]));
  const changed = after.filter(t=>pins.get(t.name)!==toolHash(t)).map(t=>t.name);
  assert.deepEqual(before.map(t=>t.name).sort(),after.map(t=>t.name).sort());
  console.log({tools:after.length, changed, before:surfaceHash(before), after:surfaceHash(after)});
  console.log('Committed catalog only. Zod refinements and feature flags require runtime checks.');
  assert.ok(changed.length>0);
}
async function servicex(repo,...shas) {
  const files = ['structure','datasets','transforms'];
  const snapshots = [];
  for (const sha of shas) {
    for (const file of files) await writeFile(join(temp,file+'.py'),await source(repo,sha,'src/servicex_mcp/tools/'+file+'.py'));
    const output = execFileSync('python3',[fileURLToPath(new URL('./limit-projection.py',import.meta.url)),temp],{encoding:'utf8'});
    snapshots.push(JSON.parse(output));
  }
  const examples = snapshots[0].tools.flatMap(({name})=>[0,1,1000,1001].map(limit=>({id:name+'/'+limit,tool:name,arguments:{limit}})));
  const results = compareExamples(...snapshots,examples);
  console.table(results);
  assert.deepEqual(results.filter(r=>r.status==='breaking').map(r=>r.id),['servicex_get_structure/0','servicex_get_structure/1001']);
  assert.ok(results.every(r=>r.status==='compatible'||r.status==='breaking'));
  console.log('Only the declared integer limit is projected. Backend and SDK error transport are outside this check.');
}
async function amadeus(repo,sha) {
  const dir='src/vs/workbench/contrib/mcp/common/';
  const code=await source(repo,sha,dir+'mcpServer.ts');
  const types=await source(repo,sha,dir+'mcpTypes.ts');
  const enumBody=types.match(/export const enum McpToolName \{[^}]+\}/)?.[0];
  const generator=code.match(/export class McpPrefixGenerator \{[\s\S]*?\n\}/)?.[0];
  const expression=code.match(/this\.id = (\(idPrefix \+ _definition\.name\)[^;]+);/)?.[1];
  assert.ok(enumBody && generator && expression);
  const file=join(temp,'vscode.mjs');
  await writeFile(file,stripTypeScriptTypes([enumBody.replace('const enum','enum'),generator,'export const toolId = (idPrefix, _definition) => '+expression].join('\n'),{mode:'transform'}));
  const {McpPrefixGenerator,toolId}=await import(pathToFileURL(file));
  const key='ai-primitives-hub:example-org:example-team-primitives:example-mcp-tools:';
  function capture(servers,names) {
    const generator=new McpPrefixGenerator();
    return servers.flatMap(server=>{
      const prefix=generator.take(server).object;
      return names.map(name=>({name:toolId(prefix,{name}),description:server+' '+name,inputSchema:{type:'object'}}));
    });
  }
  const names=Array.from({length:46},(_,i)=>'read_'+String(i+1).padStart(2,'0'));
  const serverNames=[key+'tracker',key+'gateway'];
  const baseline=capture(serverNames,names);
  const reversed=capture(serverNames,[...names].reverse());
  const inserted=capture(serverNames,['read_extra',...names]);
  const serverSwap=capture([...serverNames].reverse(),names);
  const short=['tracker','gateway'];
  const byId=new Map(baseline.map(t=>[t.name,toolHash(t)]));
  const drift=tools=>tools.filter(t=>byId.has(t.name)&&byId.get(t.name)!==toolHash(t)).length;
  console.log({sampleID:baseline[0].name,uniqueIDs:byId.size, toolReorderChanges:drift(reversed), toolInsertionChanges:drift(inserted),serverReorderChanges:drift(serverSwap),sameSurfaceOnToolReorder:surfaceHash(baseline)===surfaceHash(reversed)});
  assert.equal(byId.size,92); assert.equal(drift(reversed),0); assert.equal(drift(inserted),0); assert.equal(drift(serverSwap),92);
  assert.equal(surfaceHash(capture(short,names)),surfaceHash(capture([...short].reverse(),names)));
  console.log('Extracted VS Code workbench ID constructor and prefix generator, fresh allocation each time. This does not capture Copilot model-facing aliases or a running editor.');
}
const cases={amadeus,codemode,servicex,lightdash};
try {
  const selected=process.argv[2]||'all';
  assert.ok(selected==='all'||Object.hasOwn(cases,selected));
  for (const key of selected==='all'?Object.keys(cases):[selected]) {
    console.log(key,...revisions[key]);
    await cases[key](...revisions[key]);
  }
} finally { await rm(temp,{recursive:true,force:true}); }
