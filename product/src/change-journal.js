// Append-only signed local decisions, with private snapshots addressed by digest.
// Each event authenticates the previous event. Retain the head separately to
// detect truncation. These records are never consulted to grant runtime access.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonicalJson, presentationHash } from './hash.js';
import { forecast, hash, targetKey, selectionDigest } from './change-plan.js';
import { getVersion } from './version.js';

const hex = /^[a-f0-9]{64}$/;
function check(value) {
  if (!value) throw new Error('Review history unavailable or invalid. Check the trusted key, files and retained head.');
}
function read(file, limit) {
  const stat = fs.lstatSync(file);
  check(stat.isFile() && stat.size <= limit);
  const fd = fs.openSync(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    check(fs.fstatSync(fd).isFile());
    const bytes = fs.readFileSync(fd);
    check(bytes.length === stat.size);
    return bytes;
  } finally { fs.closeSync(fd); }
}
function initDir(p, create) {
  if (create && !fs.existsSync(p)) fs.mkdirSync(p,{mode:0o700});
  check(fs.lstatSync(p).isDirectory());
}
const journalBytes = 32 * 1024 * 1024;
const snapshotBytes = 16 * 1024 * 1024;
const has = file => !!fs.lstatSync(file,{throwIfNoEntry:false});

export function withJournal({cwd,server,publicKey,secret,head}, fn) {
  const root = path.join(cwd,'.rugsnare');
  const dir = path.join(root,'change-history');
  const name = hash(server);
  const file = path.join(dir,name+'.jsonl');
  const lock = path.join(dir,'writer.lock');
  initDir(root,false);
  if (secret || has(dir)) initDir(dir,!!secret);
  if (secret) {
    if (!has(path.join(dir,'.gitignore'))) fs.writeFileSync(path.join(dir,'.gitignore'),'*\n',{flag:'wx',mode:0o600});
    try { fs.writeFileSync(lock,'',{flag:'wx',mode:0o600}); }
    catch { throw new Error('Review history locked. Stop concurrent writers first.'); }
  }
  try {
    const raw = has(file) ? read(file,journalBytes).toString('utf8') : '';
    check(!raw || raw.endsWith('\n'));
    const rows = [];
    let last = '0'.repeat(64), used = Buffer.byteLength(raw);
    for (const line of raw ? raw.slice(0,-1).split('\n') : []) {
      let row;
      try { row=JSON.parse(line); } catch { check(false); }
      const {event,sig} = row;
      check(event?.format === 'rugsnare.change/1' && event.server === server &&
        event.seq === rows.length+1 && event.previous === last && hex.test(event.snapshot) &&
        /^[a-f0-9]{128}$/.test(sig) &&
        crypto.verify(null,Buffer.from(canonicalJson(event)),publicKey,Buffer.from(sig,'hex')));
      last=presentationHash(row);
      rows.push(event);
    }
    if (head !== undefined) check(head === last);
    const snapshotFile = id => path.join(dir,id+'.json');
    function load(id) {
      check(hex.test(id));
      const b=read(snapshotFile(id),snapshotBytes);
      check(hash(b)===id);
      return JSON.parse(b);
    }
    function append(data, fields) {
      check(secret && data.server===server);
      const bytes=Buffer.from(canonicalJson(data));
      if (bytes.length>snapshotBytes) throw new Error('Review snapshot exceeds 16 MiB.');
      const snapshot=hash(bytes), target=snapshotFile(snapshot);
      if (has(target)) check(read(target,snapshotBytes).equals(bytes));
      else fs.writeFileSync(target,bytes,{flag:'wx',mode:0o600});
      const event={...fields,format:'rugsnare.change/1',version:getVersion(),server,
        seq:rows.length+1,previous:last,scope:data.scope,snapshot,
        forecast:present(data),ts:new Date().toISOString()};
      const sig=crypto.sign(null,Buffer.from(canonicalJson(event)),secret).toString('hex');
      const row={event,sig}, line=JSON.stringify(row)+'\n';
      used+=Buffer.byteLength(line);
      check(used<=journalBytes);
      const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_APPEND|fs.constants.O_CREAT|
        (fs.constants.O_NOFOLLOW||0),0o600);
      try { check(fs.fstatSync(fd).isFile()); fs.writeFileSync(fd,line); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      last=presentationHash(row);
      rows.push(event);
      return event;
    }
    return fn({rows,load,append,head:()=>last,remaining:()=>journalBytes-used});
  } finally { if (secret) fs.unlinkSync(lock); }
}
const present = data => presentationHash(forecast(data));

export function reviewQueue(journal, data, report, reopen=false) {
  const previous = journal.rows.findLast(e=>e.action === 'inspect');
  const last = previous?.scope===data.scope ? journal.load(previous.snapshot) : null;
  const earlier = last ? new Map(forecast(last).rows.map(r=>[targetKey(r.target),r])) : new Map();
  const queue = new Map(previous?.queue?.map(q=>[targetKey(q.target),q]));
  const resolved = new Map();
  if (previous) for (const e of journal.rows.slice(previous.seq)) {
    if (e.candidateDigest) resolved.set(e.candidateDigest,e.action);
  }
  return report.rows.map(({target,candidateDigest})=>{
    const key=targetKey(target);
    const prior=earlier.get(key);
    const prev=queue.get(key);
    const done=resolved.get(candidateDigest);
    const closed=prev?.status==='declined' || done==='decline';
    const repeat=prior?.candidateDigest===candidateDigest && !!prev &&
      !(closed && reopen) && (!done || done==='decline');
    const ticket=repeat ? prev.ticket : presentationHash({candidateDigest,nonce:crypto.randomUUID()});
    const declined=repeat && closed;
    return {target,candidateDigest,ticket,observations:repeat ? prev.observations+1 : 1,
      status:declined ? 'declined' : repeat ? 'pending' : 'new'};
  });
}

// Recompute the same projection from the retained data, not today's server.
// A version mismatch is reported instead of relabelling historical evidence.
export function replay(journal,seq) {
  if (!Number.isSafeInteger(seq) || seq<1 || seq>journal.rows.length) throw new Error('Unknown review event.');
  const event=journal.rows[seq-1], data=journal.load(event.snapshot);
  const report=forecast(data);
  const match=event.forecast===presentationHash(report);
  const postState=event.action==='accept' || event.action==='prepare'
    ? selectionDigest(data,event.target,event.at)===event.selectedDigest : null;
  const selection=event.candidateDigest ? report.rows.find(r=>r.target===event.target && r.candidateDigest===event.candidateDigest) : null;
  check(event.scope===data.scope && event.server===data.server);
  return {event, signer:data.signer,policy:data.policy, signed:true,head:journal.head(),
    sameVersion:event.version===getVersion(),postState,reproduced:match && postState!==false && (!event.candidateDigest || !!selection),
    forecast:report,selection,authorization:'not_evaluated'};
}

// Compare signed observations to the last observed and last explicitly
// decided versions. A decline counts as a review, never as activation.
export function trail(journal,name) {
  function delta(prior,current) {
    if (!prior) return {state:'unmeasured'};
    const base=prior.tool;
    const fields=[];
    if (base && current) {
      const keys=['description','inputSchema','outputSchema','annotations','execution','_meta','title','icons'];
      const different=k=>Object.hasOwn(base,k)!==Object.hasOwn(current,k) ||
        canonicalJson(base[k])!==canonicalJson(current[k]);
      for (const key of keys) if (different(key)) fields.push(key);
      if ([...Object.keys(base),...Object.keys(current)].some(k=>!keys.includes(k) && different(k))) fields.push('other');
    }
    return {seq:prior.seq,action:prior.action,fields,state:!base && current ? 'added'
      : base && !current ? 'removed' : fields.length ? 'changed' : 'same'};
  }
  let previous,reviewed,scope,bytes=0;
  const entries=[];
  for (const e of journal.rows) {
    // A decision also contains an observation of all other tools. Only
    // the selected tool has actually been reviewed in that observation.
    if (!['inspect','accept','decline'].includes(e.action)) continue;
    const data=journal.load(e.snapshot);
    bytes+=Buffer.byteLength(canonicalJson(data));
    if (bytes>128*1024*1024) throw new Error('Tool trail exceeds 128 MiB. Replay individual events instead.');
    if (scope!==e.scope) { previous=reviewed=undefined; scope=e.scope; }
    const tool=Object.hasOwn(data.after,name) ? data.after[name] : null;
    const active=Object.hasOwn(data.before,name) && data.before[name].approved===true ? data.before[name] : null;
    const now={seq:e.seq,action:e.action,tool};
    entries.push({seq:e.seq,at:e.ts,action:e.action,target:e.target,scope,
      lastSeen:delta(previous,tool),lastReviewed:delta(reviewed,tool),
      activeBefore:!active ? 'no_approval' : !tool ? 'removed' : !active.reviewDigest ? 'partial'
        : active.reviewDigest===presentationHash(tool) ? 'same' : 'changed'});
    previous=now;
    if (e.action!=='inspect' && e.target===name) reviewed=now;
  }
  return {tool:name,signed:true,head:journal.head(),authorization:'not_evaluated',entries};
}
