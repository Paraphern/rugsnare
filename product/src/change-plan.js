// Read-only forecasts. Access checks, policy and actual dispatch remain separate.
import { createHash } from 'node:crypto';
import { canonicalJson, outputHash, surfaceHash, toolHash, presentationHash } from './hash.js';
import { annotationsEqual, pinTool, sourceRoute } from './pins.js';
import { catalogQuarantine } from './catalog-quarantine.js';
import { routeChanged } from './tool-return.js';
import { prepareCatalog } from './presentation.js';
import { contractDetails, metadataDigests, compareMetadataDigests } from './contract-details.js';
import { instructionsDigest } from './instructions.js';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = Object.hasOwn;
export const hash = data => createHash('sha256').update(data).digest('hex');
const validName = s => typeof s === 'string' && s.length <= 1024 && s.trim() && !/[\x00-\x1f\x7f\ud800-\udfff]/u.test(s);
function requireValue(ok, message) { if (!ok) throw new Error(message); }

function validateJson(root) {
  const todo = [[root, 0]];
  let left = 500000;
  while (todo.length) {
    const [value, depth] = todo.pop();
    requireValue(--left >= 0 && depth <= 64, 'Catalog exceeds review bounds.');
    if (value !== null && typeof value === 'object') {
      for (const [k,v] of Object.entries(value)) {
        requireValue(todo.length < left && !/[\ud800-\udfff]/u.test(k), 'Invalid review data.');
        todo.push([v,depth+1]);
      }
    } else requireValue(value === null || typeof value === 'boolean' ||
      (typeof value === 'string' && !/[\ud800-\udfff]/u.test(value)) ||
      (Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER), 'Invalid review value.');
  }
}

// No command line, URL, credentials or invocation arguments in the review context.
// The caller supplies complete pages from the two existing discovery clients.
export function capture(initial, server, observation) {
  const sp = initial.pins.servers[server];
  const {tools, initialization} = observation;
  validateJson(tools);
  requireValue(validName(server) && record(sp.tools) && Array.isArray(tools) && tools.length <= 10000,
    'Invalid review scope or catalog.');
  const seen = new Set();
  for (const t of tools) {
    requireValue(record(t) && validName(t.name) && t.name !== '__proto__' && !seen.has(t.name) &&
      record(t.inputSchema) && (!own(t,'outputSchema') || record(t.outputSchema)) &&
      (!own(t,'description') || typeof t.description === 'string') &&
      (!own(t,'annotations') || record(t.annotations)) && (!own(t,'_meta') || record(t._meta)) &&
      (!own(t._meta ?? {},'app.1mcp/route') || sourceRoute(t)), 'Invalid or ambiguous tool catalog.');
    seen.add(t.name);
  }
  const instructionHash = instructionsDigest(initialization);
  validateJson(initialization);
  const scope = presentationHash({server, endpoint:sp.cmd, identity:sp.identity ?? null,
    registered:sp.reviewRegistration ?? sp.pinnedAt, key:initial.verdict.fingerprint,
    policy:initial.pins.policyVersion, protocol:initialization.protocolVersion ?? null,
    context:observation.context ?? null});
  const origin=presentationHash(initialization.serverInfo ?? null);
  return {
    scope, origin, server, policy:initial.pins.policyVersion, signer:initial.verdict.fingerprint,
    baseHash:hash(initial.bytes), before:sp.tools,
    beforeInstructions:own(sp,'instructionsHash') ? sp.instructionsHash : 'unmeasured',
    instructions:initialization.instructions ?? null, instructionHash,
    after:Object.fromEntries(tools.map(t=>[t.name,t])),
  };
}

function descriptor(name,pin) {
  return { name, description:pin.description ?? '', inputSchema:pin.inputSchema,
    ...(pin.outputSchema && {outputSchema:pin.outputSchema}), ...(pin.annotations && {annotations:pin.annotations}) };
}

export function targetKey(target) {
  return target === null ? 'instructions' : 'tool:' + target;
}

// Scope includes server registration and endpoint. Other tools never grant
// approval. The caller also checks that the signed local store hasn't moved.
export function tokenFor(data, target) {
  return presentationHash({format:'rugsnare.review-selection/1',scope:data.scope,origin:data.origin,
    base:target === null || !own(data.before,target) ? null : data.before[target],
    target, beforeInstructions:data.beforeInstructions, instructions:data.instructionHash,
    candidate:target === null ? data.instructionHash : own(data.after,target) ? data.after[target] : null});
}

export function forecast(data) {
  const {before,after} = data;
  const instructions = data.beforeInstructions === 'unmeasured' ? 'unmeasured'
    : data.beforeInstructions === data.instructionHash ? 'same' : 'changed';
  const affected = [], unchanged = [], metadata = [], added = [], rows = [];
  const allApproved = [];
  for (const name of [...new Set([...Object.keys(before),...Object.keys(after)])].sort()) {
    const pin = own(before,name) ? before[name] : null;
    const tool = own(after,name) ? after[name] : null;
    const approved = pin?.approved === true;
    if (approved) allApproved.push(name);
    const reasons = [];
    let formatting = false;
    if (!tool) reasons.push('missing');
    else if (!approved) reasons.push(pin ? 'unapproved' : 'new');
    else {
      if (pin.hash !== toolHash(tool)) reasons.push('definition');
      if ((pin.outputHash ?? null) !== outputHash(tool)) reasons.push('output');
      if (pin.annotations !== undefined && !annotationsEqual(pin.annotations,tool.annotations)) reasons.push('annotations');
      if (routeChanged(pin,tool)) reasons.push('route');
      if (reasons.length === 1 && reasons[0] === 'definition') {
        const adjusted = prepareCatalog([tool], {tools:before}, 'reviewed-text').tools[0];
        formatting = adjusted !== tool && toolHash(adjusted) === pin.hash;
      }
    }
    const strictChange = reasons.length > 0;
    if (approved && !strictChange && pin.reviewDigest && pin.reviewDigest !== presentationHash(tool))
      reasons.push('extra-fields');
    if (approved) {
      if (strictChange) affected.push(name);
      else if (reasons.length) metadata.push(name);
      else unchanged.push(name);
    } else if (tool) added.push(name);
    if (!reasons.length) continue;
    const detail = tool && pin ? contractDetails(descriptor(name,pin),tool,
      {beforeExtrasComplete:false,afterExtrasComplete:true}) : null;
    if (detail) detail.metadata=compareMetadataDigests(pin.reviewMetadata,tool,detail.metadata);
    rows.push({target:name, reasons, approvedBefore:approved, strictAffected:approved && strictChange,
      reviewedTextEligible:formatting, detail, candidateDigest:tokenFor(data,name)});
  }
  if (instructions !== 'same') rows.unshift({target:null, reasons:['instructions-'+instructions],
    candidateDigest:tokenFor(data,null)});
  const catalog=catalogQuarantine('catalog',{tools:before},()=>{});
  catalog.page(Object.values(after));
  const catalogReason=catalog.reason(1,1);
  const cosmetic=new Set(rows.filter(r=>r.reviewedTextEligible).map(r=>r.target));
  return { format:'rugsnare.forecast/1', authorization:'not_evaluated',
    model:'strict-tool-after-complete-discovery', instructions, affectedApprovals:affected,
    instructionGuardAffected:instructions === 'same' ? [] : allApproved,
    catalogReason, catalogScopeAffected:catalogReason ? allApproved : affected,
    reviewedTextAffected:affected.filter(name=>!cosmetic.has(name)),
    metadataReview:metadata, newOrUnapproved:added, unchanged:unchanged.length,
    incompleteDescriptors:Object.values(before).filter(p=>!p.reviewDigest).length, rows };
}

// Apply only the reviewed target to a fresh copy. The interop surface is
// reconstructed from the approved store, never from unreviewed live peers.
export function applySelection(pins, data, target, at) {
  const next = structuredClone(pins);
  const sp = next.servers[data.server];
  if (target === null) sp.instructionsHash = data.instructionHash;
  else {
    if (!own(data.after,target)) delete sp.tools[target];
    else {
      const t = data.after[target];
      const p = pinTool(sp,t,toolHash(t),{reason:'approve',approved:true});
      p.reviewDigest = presentationHash(t);
      p.reviewMetadata = metadataDigests(t);
      p.pinnedAt = at;
      if (!own(data.before,target) || data.before[target]?.firstSeen == null) p.firstSeen = at;
    }
    sp.surfaceHash = surfaceHash(Object.entries(sp.tools).filter(([,p])=>p.approved)
      .map(([name,p])=>descriptor(name,p)));
  }
  return next;
}

// Reproduce just the reviewed server's tool set and instructions from the
// private snapshot. The complete pin file can contain unrelated credentials.
export function selectionDigest(data, target, at) {
  const prior={tools:data.before};
  if (data.beforeInstructions!=='unmeasured') prior.instructionsHash=data.beforeInstructions;
  const initial={servers:{[data.server]:prior}};
  const applied=applySelection(initial,data,target,at).servers[data.server];
  return presentationHash({tools:applied.tools,instructions:applied.instructionsHash ?? null,
    measured:Object.hasOwn(applied,'instructionsHash'),surface:applied.surfaceHash ?? null});
}
