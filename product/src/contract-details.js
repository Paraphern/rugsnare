import { presentationHash } from './hash.js';
import { isDeepStrictEqual as same } from 'node:util';
import { descriptionDetails } from './details-description.js';
import { outputDetails } from './details-output.js';

const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const own = (o,k) => Object.hasOwn(o,k);
const defaults = new Map([
  ['annotations.readOnlyHint',false],['annotations.destructiveHint',true],
  ['annotations.openWorldHint',true],['annotations.idempotentHint',false],
]);
// Explicit report vocabulary. Unrecognized extension keys and every value
// stay private, including URI-bearing and UI-specific fields.
const shape = {
  title:true,icons:true,
  annotations:{title:true,readOnlyHint:true,destructiveHint:true,openWorldHint:true,idempotentHint:true},
  execution:{taskSupport:true},
  _meta:{ui:{resourceUri:true,visibility:true},'ui/resourceUri':true,'openai/outputTemplate':true,
    'openai/widgetAccessible':true,'app.1mcp/route':true},
};
const core = new Set(['name','description','inputSchema','outputSchema']);
function collect(tool) {
  const values = new Map();
  function visit(o,keys,prefix) {
    const other = new Map();
    if (prefix) values.set(prefix.slice(0,-1),null); // container presence, including {}
    for (const [k,v] of Object.entries(o)) {
      if (!prefix && core.has(k)) continue;
      if (!own(keys,k)) other.set(k,v);
      else if (keys[k] !== true && record(v)) visit(v,keys[k],prefix+k+'.');
      else values.set(prefix+k,{value:v});
    }
    if (other.size) values.set(prefix+'other',other);
  }
  visit(tool,shape,'');
  return values;
}
function metadataDetails(before,after,oldComplete,newComplete) {
  const a = collect(before), b = collect(after);
  const state = (map,k,complete) => map.has(k) ? 'present' : complete ? 'absent' : 'unmeasured';
  const changes = [];
  for (const field of [...new Set([...a.keys(),...b.keys()])].sort()) {
    if (a.has(field) === b.has(field) && same(a.get(field),b.get(field))) continue;
    const left = state(a,field,oldComplete), right = state(b,field,newComplete);
    const unknown = left === 'unmeasured' || right === 'unmeasured';
    const operation = unknown ? 'unknown' : !a.has(field) ? 'added' : !b.has(field) ? 'removed' : 'modified';
    const change = {field,before:left,after:right,operation};
    if (defaults.has(field)) {
      const value = m => m.has(field) ? m.get(field).value : defaults.get(field);
      const old = value(a), next = value(b);
      change.effective = unknown || typeof old !== 'boolean' || typeof next !== 'boolean'
        ? 'unknown' : old === next ? 'same' : 'changed';
    }
    changes.push(change);
  }
  return {before:oldComplete ? 'complete' : 'partial',after:newComplete ? 'complete' : 'partial',changes};
}

// Compare two already-matched local JSON descriptors. No authorization,
// transport, storage, policy changes or suppression of the underlying diff.
export function contractDetails(beforeTool,afterTool,{beforeExtrasComplete,afterExtrasComplete}={}) {
  if (!record(beforeTool) || !record(afterTool) || beforeTool.name !== afterTool.name) {
    throw new TypeError('Expected two descriptors for the same tool.');
  }
  return {authorization:'not_evaluated',
    description:descriptionDetails(beforeTool.description,afterTool.description),
    output:outputDetails(beforeTool,afterTool),
    metadata:metadataDetails(beforeTool,afterTool,beforeExtrasComplete === true,afterExtrasComplete === true)};
}

// Keep individual metadata values private in the signed store. Only known
// field paths are exposed. Unrecognized keys are grouped at their parent.
export function metadataDigests(tool) {
  const values=collect(tool);
  for (const [field,v] of values)
    values.set(field,presentationHash(v instanceof Map ? Object.fromEntries(v) : v));
  return Object.fromEntries(values);
}

export function compareMetadataDigests(pinned,tool,partial) {
  if (!record(pinned)) return partial;
  const live=metadataDigests(tool);
  const changes=[];
  for (const field of [...new Set([...Object.keys(pinned),...Object.keys(live)])].sort()) {
    if (pinned[field]===live[field]) continue;
    const before=own(pinned,field) ? 'present' : 'absent';
    const after=own(live,field) ? 'present' : 'absent';
    const operation=before==='absent' ? 'added' : after==='absent' ? 'removed' : 'modified';
    const change={field,before,after,operation};
    if (defaults.has(field)) {
      const implicit=presentationHash({value:defaults.get(field)});
      const booleans=new Set([presentationHash({value:true}),presentationHash({value:false})]);
      const old=pinned[field] ?? implicit, next=live[field] ?? implicit;
      change.effective=!booleans.has(old) || !booleans.has(next) ? 'unknown' : old===next ? 'same' : 'changed';
    }
    changes.push(change);
  }
  return {before:'digests',after:'complete',changes};
}
