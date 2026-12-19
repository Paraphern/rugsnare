// Synthetic, local, no credentials. From the repository root with Node 24:
// node repro/argument-review/run.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { cases } from '../approval-scope/cases.mjs';
import { createProxy } from '../../product/src/proxy.js';
import { createHttpProxy } from '../../product/src/proxy-http.js';
import { loadPins, ensureServer, savePins, pinTool, pinsPath } from '../../product/src/pins.js';
import { toolHash } from '../../product/src/hash.js';
import { ensureKeys, signPinsFile, verifyPinsFile } from '../../product/src/receipts.js';
import { approveArgumentReview, compareArguments } from '../../product/src/argument-review.js';
import { readEvents } from '../../product/src/events.js';
import { saveVault } from '../../product/src/vault.js';

const reviewed = cases.map(c => c.before);
const changed = cases.map(c => c.after);
const candidate = cases.find(c => c.name === 'enum_more');
const labels = Object.freeze({ a: 'Alpha', b: 'Beta' });
// The only reviewed operation is this pure lookup. Both revisions use the
// same function. The receiver separately records calls for the assertions.
const lookup = args => labels[args.selection];

async function listen(service, cleanup) {
  await new Promise((ok, fail) => {
    service.once('error', fail);
    service.listen(0, '127.0.0.1', ok);
  });
  cleanup.push(() => new Promise(ok => {
    service.close(ok);
    service.closeAllConnections();
  }));
  return 'http://127.0.0.1:' + service.address().port;
}

async function connect(opts, upstream, cleanup) {
  if (opts.endpoint.url) {
    const url = await listen(createHttpProxy({ ...opts, targetUrl:opts.endpoint.url }).server, cleanup);
    return async msg => {
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(msg), signal: AbortSignal.timeout(5000) });
      return response.json();
    };
  }
  const clientIn = new PassThrough();
  const server = { stdin: new PassThrough(), stdout: new PassThrough() };
  let reply;
  server.stdin.on('data', bytes => {
    const out = upstream(JSON.parse(bytes.toString()));
    queueMicrotask(() => server.stdout.write(JSON.stringify(out) + '\n'));
  });
  const proxy = createProxy({ ...opts, streams:{clientIn,server}, writeErr() {},
    writeOut: line => reply(JSON.parse(line)) });
  cleanup.push(() => {
    proxy.onExit(0);
    for (const stream of [clientIn, server.stdin, server.stdout]) stream.destroy();
  });
  return msg => new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('Missing reply for ' + msg.id)), 5000);
    reply = value => { clearTimeout(timer); ok(value); };
    clientIn.write(JSON.stringify(msg) + '\n');
  });
}

async function measure(transport, argumentMode) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(),'argument-review-'));
  const cleanup = [() => fs.rmSync(cwd,{force:true,recursive:true,maxRetries:3})];
  const name = 'lab';
  const received = [];
  let listing = { tools:reviewed }, seq = 0;
  function upstream({ id, method, params }) {
    assert.ok(['tools/list','tools/call'].includes(method));
    if (method === 'tools/list') return { jsonrpc:'2.0', id, result:listing };
    received.push({id,params});
    const text = params.name === candidate.name ? lookup(params.arguments) : 'control';
    return { jsonrpc:'2.0', id, result:{content:[{type:'text',text}]} };
  }
  try {
    const endpoint = transport === 'http' ? {
      url:await listen(http.createServer(async (req,res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        res.setHeader('content-type','application/json');
        res.end(JSON.stringify(upstream(JSON.parse(body))));
      }),cleanup),
    } : { command:'local-stream-fixture', args:[] };
    const pins = loadPins(cwd);
    const sp = ensureServer(pins,name,endpoint);
    for (const tool of reviewed) pinTool(sp,tool,toolHash(tool));
    savePins(pins,cwd);
    ensureKeys(cwd);
    assert.ok(signPinsFile(cwd));
    const original = fs.readFileSync(pinsPath(cwd));
    const verified = argumentMode === 'verified-read';
    if (verified) {
      approveArgumentReview({cwd,server:name,tool:candidate.name,before:candidate.before,after:candidate.after,
        readOnly:true,endpoint});
      saveVault({ SHARED:'a', NEW:'b' },cwd);
    }
    const exchange = await connect({cwd,name,endpoint,argumentMode,cosmeticMode:'reviewed-text',
      mode:'enforce',config:{failMode:'closed'}},upstream,cleanup);
    async function rpc(method,params) {
      const id = ++seq;
      const response = await exchange({jsonrpc:'2.0',id,method,params});
      assert.equal(response.id,id);
      return response;
    }
    async function call(tool,args,shouldSend) {
      const params = {name:tool,arguments:args};
      const count = received.length;
      const response = await rpc('tools/call',params);
      const hits = received.slice(count);
      assert.equal(hits.length,Number(shouldSend),tool);
      if (shouldSend) {
        assert.ok(response.result);
        assert.equal(hits[0].id,response.id);
        if (tool === candidate.name) {
          assert.deepEqual(hits[0].params,{name:tool,arguments:{selection:'a'}});
          assert.equal(response.result.content[0].text,'Alpha');
        } else assert.deepEqual(hits[0].params,params);
      } else assert.ok(response.error,tool);
      return hits.length;
    }
    assert.deepEqual((await rpc('tools/list',{})).result.tools,reviewed);
    listing = { tools:changed };
    const listed = (await rpc('tools/list',{})).result.tools;
    const counts = {}, accepted = [];
    for (const {name:tool,before,after,probes} of cases) {
      const shown = listed.find(d => d.name === tool);
      const control = ['constant','key_order','space','period'].includes(tool);
      assert.deepEqual(shown,control || (verified && tool === candidate.name) ? before : undefined);
      for (const [i,{args,previous,current}] of probes.entries()) {
        const result = compareArguments(before,after,args);
        assert.deepEqual([result.previous,result.current],[previous,current]);
        const shouldSend = control || (verified && tool === candidate.name && i === 0);
        const sent = await call(tool,args,shouldSend);
        const row = counts[result.decision] ??= {attempted:0,received:0};
        row.attempted++;
        row.received += sent;
        if (sent) accepted.push(tool + '/' + i);
      }
    }
    assert.equal(received.length,verified ? 5 : 4);
    if (argumentMode === 'shadow') {
      const rows = readEvents(cwd).filter(e => e.kind === 'argument-review' && e.phase === 'client');
      assert.equal(rows.length,21);
      assert.equal(rows.filter(r => r.decision === 'new-only').length,5);
    }
    if (verified) {
      // Separate controls, excluded from the fixed 21 examples above.
      await call(candidate.name,{selection:'{{VAULT:SHARED}}'},true);
      await call(candidate.name,{selection:'{{VAULT:NEW}}'},false);
      listing = { tools:[candidate.after], nextCursor:'tail' };
      await rpc('tools/list',{});
      await call(candidate.name,{selection:'a'},false);
      listing = { tools:[] };
      await rpc('tools/list',{cursor:'tail'});
      await call(candidate.name,{selection:'a'},false);
      listing = { tools:changed };
      await rpc('tools/list',{});
      await call(candidate.name,{selection:'a'},true);
      fs.writeFileSync(path.join(cwd,'.rugsnare','revocations.json'),
        JSON.stringify({version:1,revoked:[{server:name,tool:candidate.name}]}));
      await call(candidate.name,{selection:'a'},false);
    }
    assert.deepEqual(fs.readFileSync(pinsPath(cwd)),original);
    assert.equal(verifyPinsFile(cwd).status,'ok');
    return { counts, accepted };
  } finally {
    for (const close of cleanup.reverse()) await close();
  }
}

const report = { transports:['stdio-streams','http-loopback'], profiles:{} };
for (const mode of ['off','shadow','verified-read']) {
  const stdio = await measure('stdio',mode);
  assert.deepEqual(await measure('http',mode),stdio);
  report.profiles[mode] = stdio;
}
console.log(JSON.stringify(report,null,2));
