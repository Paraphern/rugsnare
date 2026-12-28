import fs from 'node:fs';
import { createPublicKey } from 'node:crypto';
import { canonicalJson } from './hash.js';
import { policyVersionFor, buildIdentity, compareIdentity, stableStringify } from './pins.js';
import { readVerifiedPins, checkPinUpdate, loadPrivateKey, pinsPubPath, keyFingerprint } from './receipts.js';
import { commitMigration } from './migration.js';
import { serverCommand } from './discovery.js';
import { fetchTools } from './rpc.js';
import { fetchToolsHttp } from './rpc-http.js';
import { resolveAuth } from './auth.js';
import { prepareAccess } from './access.js';
import { createRevocationGuard } from './revocations.js';
import { capture, forecast, applySelection, selectionDigest, hash } from './change-plan.js';
import { withJournal, replay, reviewQueue, trail } from './change-journal.js';

const help = `Selective review on a signed baseline. Use the original trusted configuration.
  rugsnare change forecast SERVER [--config FILE] [--access-profile NAME] [--approval-max-age SECONDS]
  rugsnare change inspect SERVER [--config FILE] [--reopen]
  rugsnare change show SERVER SEQ --tool NAME | --instructions
  rugsnare change accept SERVER (--tool NAME | --instructions) --confirm TICKET [--config FILE]
  rugsnare change decline SERVER (--tool NAME | --instructions) --confirm TICKET [--config FILE]
  rugsnare change history SERVER [--head HASH]
  rugsnare change trail SERVER --tool NAME [--head HASH]
  rugsnare change replay SERVER SEQ [--head HASH]

Forecast, inspect, accept and decline contact the signed server (or run its
stdio command). Forecast changes no state. Inspect retains private definitions
in .rugsnare/change-history. Show prints private data. Check both versions.
For a decision, copy the matching queue ticket to --confirm. A null target
means shared instructions. --reopen makes declined items pending again.
Optional --head HASH also checks continuity on inspect, show and decisions.
Accept updates one pin or removes it if missing. Decline records a decision
without changing access. Keep the latest head separately. Stop writers and
proxies before accepting. Restart after acceptance. No command calls tools.`;

const hex = /^[a-f0-9]{64}$/;
function expect(ok, error='Invalid arguments. See rugsnare change --help.') { if (!ok) throw new Error(error); }
function parse([action,server,...rest]) {
  const options = {forecast:['config','access-profile','approval-max-age'],
    inspect:['config','reopen','head'],show:['tool','instructions','head'],trail:['tool','head'],
    history:['head'],replay:['head'],accept:['config','tool','instructions','confirm','head'],
    decline:['config','tool','instructions','confirm','head']};
  expect(Object.hasOwn(options,action) && server && !server.startsWith('-'));
  const opts={action,server};
  if (['replay','show'].includes(action)) {
    const n=rest.shift();
    expect(/^[1-9][0-9]*$/.test(n));
    opts.seq=Number(n);
  }
  while (rest.length) {
    const arg=rest.shift(), key=arg.slice(2);
    expect(arg.startsWith('--') && options[action].includes(key) && !Object.hasOwn(opts,key));
    if (['reopen','instructions'].includes(key)) opts[key]=true;
    else {
      const value=rest.shift();
      expect(value && !value.startsWith('--'));
      opts[key]=value;
    }
  }
  if (options[action].includes('tool')) {
    expect(Boolean(opts.tool)!==Boolean(opts.instructions));
    opts.target=opts.tool ?? null;
  }
  if (options[action].includes('confirm')) expect(hex.test(opts.confirm));
  if (opts.head) expect(hex.test(opts.head));
  if (opts['approval-max-age']) expect(/^[1-9][0-9]{0,7}$/.test(opts['approval-max-age']));
  return opts;
}
function readKey(cwd) {
  const file=pinsPubPath(cwd);
  expect(fs.lstatSync(file,{throwIfNoEntry:false})?.isFile(),'A trusted pins.pub.pem is required.');
  const pem=fs.readFileSync(file);
  return {publicKey:createPublicKey(pem), fingerprint:keyFingerprint(pem)};
}
async function discover(cwd,sp,o,io) {
  let entry=sp.cmd;
  if (o.config) {
    const servers=io.readServersFromConfigFile(o.config);
    expect(Object.hasOwn(servers,o.server),'Unknown server in --config.');
    entry=servers[o.server];
    io.requireOriginalServer(entry);
  }
  const {command,args,env}=serverCommand(entry);
  const endpoint=entry.url ? {url:entry.url} : {command,args};
  expect(canonicalJson(endpoint)===canonicalJson(sp.cmd) && !compareIdentity(sp.identity,buildIdentity(endpoint)),
    'Server identity changed. Review the endpoint and installation before selective approval.');
  expect(!entry.url || !entry.url.includes('${'),'Use a fixed reviewed URL for selective approval.');
  try {
    const headers=entry.url ? resolveAuth(entry) : {};
    const observation=entry.url
      ? await fetchToolsHttp({url:entry.url,headers,env,captureInit:true,toolsOnly:true})
      : await fetchTools({command,args,env,cwd,captureInit:true,toolsOnly:true});
    // Bind review to the configured connection, without storing credentials.
    observation.context=hash(canonicalJson({headers,env}));
    return observation;
  } catch { throw new Error('Failed to obtain a complete catalog. No decision was applied.'); }
}
function offline(j,o) {
  if (o.action==='trail') return trail(j,o.tool);
  if (o.action==='history') return {head:j.head(),events:j.rows.map(e=>({
    seq:e.seq,at:e.ts,action:e.action,target:e.target,version:e.version,signer:e.signer,
    request:e.request,backup:e.backup,afterHash:e.afterHash
  }))};
  const result=replay(j,o.seq);
  if (o.action==='replay') {
    if (!result.reproduced) process.exitCode=1;
    return result;
  }
  const data=j.load(result.event.snapshot);
  const row=result.forecast.rows.find(r=>r.target===o.target);
  expect(row,'This selection is not part of that review.');
  const tool=o.target;
  return {private:true,scope:data.scope,seq:o.seq,selection:row,ticket:result.event.queue?.find(q=>q.target===tool)?.ticket,
    before:tool===null ? {hash:data.beforeInstructions} : Object.hasOwn(data.before,tool) ? data.before[tool] : null,
    after:tool===null ? {instructions:data.instructions} : Object.hasOwn(data.after,tool) ? data.after[tool] : null};
}
function decide(j,o,initial,data,cwd) {
  checkPinUpdate(initial,cwd);
  const report=forecast(data);
  const signer=data.signer;
  if (o.action==='inspect') {
    const queue=reviewQueue(j,data,report,o.reopen);
    const entry=j.append(data,{action:'inspect',signer,queue});
    return {...report,seq:entry.seq,head:j.head(),queue,
      requests:queue.filter(q=>q.status==='new').length};
  }
  const last=j.rows.findLast(e=>e.action==='inspect');
  const q=last?.queue.find(row=>row.target===o.target);
  const row=report.rows.find(row=>row.target===o.target);
  expect(last?.scope===data.scope && q && row && q.candidateDigest===row.candidateDigest &&
    q.ticket===o.confirm && q.status!=='declined' && !j.rows.slice(last.seq).some(e=>e.ticket===q.ticket),
    'Stale or unreviewed selection. Inspect the current catalog again.');
  expect(o.action==='decline' || !o.tool || report.instructions==='same',
    'Review shared instructions first, then inspect the tool again.');
  const selection={signer,request:last.seq,target:o.target,candidateDigest:row.candidateDigest,ticket:q.ticket,
    reasons:row.reasons};
  if (o.action==='decline') {
    const entry=j.append(data,{...selection,action:'decline'});
    return {action:'decline',seq:entry.seq,head:j.head(),pinsChanged:false};
  }
  if (o.tool && Object.hasOwn(data.after,o.tool)) {
    const denied=createRevocationGuard(cwd,o.server)({method:'tools/call',params:{name:o.tool}});
    expect(!denied,'Revocation or unavailable revocation state. Approval refused.');
  }
  const at=new Date().toISOString();
  const next=applySelection(initial.pins,data,o.target,at);
  const selectedDigest=selectionDigest(data,o.target,at);
  const afterHash=hash(stableStringify(next,2)+'\n');
  expect(j.remaining()>32768,'Insufficient journal capacity. Archive and review before continuing.');
  // Write intention first. An interrupted operation is never recorded as applied.
  const intent=j.append(data,{...selection,action:'prepare',at,selectedDigest,afterHash});
  let tx;
  try { tx=commitMigration(cwd,next,initial); }
  catch (error) {
    j.append(data,{...selection,action:'interrupted',intent:intent.seq});
    throw error;
  }
  try {
    const stored=readVerifiedPins(cwd);
    expect(stored.verdict.status==='ok' && hash(stored.bytes)===afterHash);
    const entry=j.append(data,{...selection,action:'accept',at,selectedDigest,afterHash,intent:intent.seq,backup:tx.backup});
    return {action:'accept',target:o.target,seq:entry.seq,head:j.head(),backup:tx.backup,
      pinsChanged:tx.rewritten,restartRequired:true};
  } catch {
    throw new Error('Pin update completed but receipt unconfirmed. Stop and inspect the signed store. Backup '+tx.backup);
  }
}
export async function executeChange(args,io={},cwd=process.cwd()) {
  const opts=parse(args);
  const {server,action,head}=opts;
  const {publicKey,fingerprint}=readKey(cwd);
  if (['history','show','replay','trail'].includes(action))
    return withJournal({cwd,server,publicKey,head},j=>offline(j,opts));
  const initial=readVerifiedPins(cwd);
  expect(initial.verdict.status==='ok' && initial.verdict.fingerprint===fingerprint &&
    initial.pins.policyVersion===policyVersionFor() && Object.hasOwn(initial.pins.servers,server),
    'A current signed server baseline is required.');
  const sp=initial.pins.servers[server];
  expect(sp?.cmd && sp.pinnedAt,'Missing original server registration.');
  const secret=action==='forecast' ? null : loadPrivateKey(cwd);
  if (action!=='forecast') expect(secret && createPublicKey(secret).equals(publicKey),
    'Use the trusted signing machine for the private review journal.');
  const accessProfile=opts['access-profile'];
  const approvalMaxAge=opts['approval-max-age'] ? Number(opts['approval-max-age']) : undefined;
  // Only the static profile and age filters apply here. No transport
  // authentication or effective authorization decision is being made.
  const filters=accessProfile || approvalMaxAge ? prepareAccess({cwd,server,mode:'enforce',
    transport:'stdio',accessProfile,approvalMaxAge}) : null;
  const observation=await discover(cwd,sp,opts,io);
  const data=JSON.parse(canonicalJson(capture(initial,server,observation)));
  if (action==='forecast') {
    checkPinUpdate(initial,cwd);
    const report=forecast(data);
    if (filters) {
      expect(canonicalJson(filters.pins)===canonicalJson(initial.pins),'The signed baseline changed.');
      const excluded=[], eligible=new Set();
      for (const [name,pin] of Object.entries(data.before)) {
        if (pin.approved !== true) continue;
        const denied=filters.check({method:'tools/call',params:{name}});
        if (denied) excluded.push(denied);
        else eligible.add(name);
      }
      const relevant=names=>names.filter(name=>eligible.has(name));
      report.filtered={accessProfile,approvalMaxAge,excluded,eligibleCount:eligible.size,
        strict:relevant(report.affectedApprovals),reviewedText:relevant(report.reviewedTextAffected),
        catalog:relevant(report.catalogScopeAffected),instructions:relevant(report.instructionGuardAffected)};
    }
    return report;
  }
  return withJournal({cwd,server,publicKey,secret,head},j=>decide(j,opts,initial,data,cwd));
}
export async function changeCommand(args,io) {
  if (!args.length || args[0]==='--help' || args[0]==='-h') return console.log(help);
  const result=await executeChange(args,io);
  // Escape formatting controls in untrusted tool names and private review text.
  console.log(JSON.stringify(result,null,2).replace(/[\p{Cf}\u2028\u2029\u007f-\u009f]/gu,
    s=>s.split('').map(c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')).join('')));
}
