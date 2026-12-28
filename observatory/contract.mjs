// Deliberately narrower than fetchTools: contract metadata only.
import { createHash } from 'node:crypto';
import { canonicalJson, toolHash } from '../product/src/hash.js';
import { collectToolPages } from '../product/src/tool-pages.js';
import { httpRpc } from '../product/src/rpc-http.js';
import { getVersion } from '../product/src/version.js';
import { readFileSync } from 'node:fs';

const hash = value => createHash('sha256').update(canonicalJson(value)).digest('hex');
const obj = x => x && typeof x === 'object' && !Array.isArray(x);
export const members = JSON.parse(readFileSync(new URL('./members.json',import.meta.url)));
// Both panels run the checked-out product sources. Keep this separate from
// the observed package version and from the negotiated MCP protocol.
export const clientInfo = Object.freeze({name:'rugsnare',version:getVersion()});
if (typeof clientInfo.version !== 'string' || !clientInfo.version.trim())
  throw new Error('Missing RugSnare client version');
const urls = new Map([['A005','https://mcp.context7.com/mcp'],['A006','https://mcp.deepwiki.com/mcp']]);
export class Failure extends Error {}

export function project(tools) {
  const seen = new Set();
  if (!Array.isArray(tools) || tools.length > 10000) throw new Failure('catalog_limit');
  // Empty can mean an unconfigured service. Keep it out of the removal denominator.
  if (!tools.length) throw new Failure('empty_catalog');
  return tools.map(t => {
    if (!obj(t) || typeof t.name !== 'string' || !t.name.trim() || seen.has(t.name) ||
        !obj(t.inputSchema) || (t.description != null && typeof t.description !== 'string') ||
        (t.outputSchema != null && !obj(t.outputSchema)) || (t.annotations != null && !obj(t.annotations)))
      throw new Failure('invalid_catalog');
    seen.add(t.name);
    return {nameHash:hash(t.name),toolHash:toolHash(t),descriptionHash:hash(t.description ?? ''),
      inputHash:hash(t.inputSchema),outputHash:hash(t.outputSchema ?? null),annotationsHash:hash(t.annotations ?? null)};
  });
}
export async function list(exchange, onCatalog) {
  const init = await exchange({jsonrpc:'2.0',id:1,method:'initialize',
    params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo}});
  const protocol = init?.result?.protocolVersion;
  if (init?.id !== 1 || init.error || typeof protocol !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(protocol))
    throw new Failure('initialize_failed');
  await exchange({jsonrpc:'2.0',method:'notifications/initialized'}, protocol);
  let bytes = 0;
  try {
    const tools = await collectToolPages(async (params, page) => {
      const result = await exchange({jsonrpc:'2.0',id:page+2,method:'tools/list',params},protocol);
      if (result?.id !== page+2) throw new Failure('rpc_mismatch');
      bytes += Buffer.byteLength(JSON.stringify(result));
      if (bytes > 16*1024*1024) throw new Failure('catalog_limit');
      return result;
    });
    const result={protocol,tools:project(tools)};
    // Optional research diagnostics must never turn a valid listing into an error.
    if(onCatalog)try{onCatalog(tools);}catch{}
    return result;
  } catch (e) {
    throw e instanceof Failure ? e : new Failure('incomplete_catalog');
  }
}
export async function hosted(member) {
  if (!urls.has(member.id) || member.url !== urls.get(member.id)) throw new Failure('invalid_profile');
  let sessionId;
  const until=Date.now()+30000;
  return list(async (message, protocol) => {
    const timeoutMs=Math.min(12000,until-Date.now());
    if (timeoutMs < 1) throw new Failure('listing_timeout');
    try {
      const response=await httpRpc({url:member.url, message, sessionId, timeoutMs, protocolVersion:protocol});
      sessionId=response.sessionId ?? sessionId;
      return response;
    } catch (e) {
      if (/^HTTP (401|403):/.test(e.message)) throw new Failure('access_required');
      if (/^HTTP 429:/.test(e.message)) throw new Failure('rate_limit');
      throw new Failure('provider_unavailable');
    }
  });
}
export function profile(member, imageSeries) {
  return hash({member, imageSeries, policy:'direct-v1', authentication:'none'});
}
