// Explicit protocol pin: legacy remains the default; modern never downgrades.
export const MODERN_VERSION = '2026-07-28';
export const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
export const CAP_KEY = 'io.modelcontextprotocol/clientCapabilities';
export const CLIENT_KEY = 'io.modelcontextprotocol/clientInfo';
export const SERVER_KEY = 'io.modelcontextprotocol/serverInfo';

export function useModern(protocolVersion = process.env.RUGSNARE_MCP_PROTOCOL) {
  if (protocolVersion == null || protocolVersion === '' || protocolVersion === '2025-06-18') return false;
  if (protocolVersion === MODERN_VERSION) return true;
  throw new Error('Unsupported RugSnare protocol pin: ' + protocolVersion);
}

export function modernParams(params = {}, clientName = 'rugsnare') {
  return { ...params, _meta: {
    [VERSION_KEY]: MODERN_VERSION, [CAP_KEY]: {},
    [CLIENT_KEY]: { name: clientName, version: '1' },
  } };
}

export function modernHeaders(message) {
  const version = message?.params?._meta?.[VERSION_KEY];
  if (version !== MODERN_VERSION) return null;
  const headers = { 'mcp-protocol-version': version, 'mcp-method': message.method };
  const names = { 'tools/call': 'name', 'prompts/get': 'name', 'resources/read': 'uri' };
  if (Object.hasOwn(names, message.method)) {
    const name = message.params[names[message.method]];
    if (typeof name !== 'string') throw new Error('Missing MCP routing name');
    headers['mcp-name'] = /^[!-~]+$/.test(name) && !name.startsWith('=?base64?')
      ? name : '=?base64?' + Buffer.from(name, 'utf8').toString('base64') + '?=';
  }
  return headers;
}

export function completeModern(response) {
  if (response?.error) return response;
  if (response?.result?.resultType !== 'complete') throw new Error('Incomplete or unsupported modern MCP result');
  return response;
}

export function verifyDiscovery(response) {
  completeModern(response);
  if (response.error || !Array.isArray(response.result?.supportedVersions) ||
      !response.result.supportedVersions.includes(MODERN_VERSION)) {
    throw new Error('Pinned modern MCP discovery failed; no downgrade');
  }
  return response.result;
}

// For cross-era canary comparison, remove only protocol bookkeeping,
// retaining application-defined metadata and all tool result content.
export function applicationResult(response) {
  if (response?.error || !response?.result) return response;
  const { resultType, _meta, ...result } = response.result;
  if (_meta && typeof _meta === 'object' && !Array.isArray(_meta)) {
    const { [SERVER_KEY]: _identity, ...rest } = _meta;
    if (Object.keys(rest).length) result._meta = rest;
  } else if (_meta !== undefined) result._meta = _meta;
  return { ...response, result };
}

export function modernMessage(message) {
  return message?.method === 'server/discover' ||
    Object.hasOwn(message?.params?._meta ?? {}, VERSION_KEY);
}

export function validModernRequest(message) {
  const meta = message?.params?._meta;
  return message?.jsonrpc === '2.0' && typeof message.method === 'string' &&
    (typeof message.id === 'string' || Number.isSafeInteger(message.id)) &&
    meta?.[VERSION_KEY] === MODERN_VERSION &&
    meta[CAP_KEY] !== null && typeof meta[CAP_KEY] === 'object' && !Array.isArray(meta[CAP_KEY]);
}

export function matchingModernHeaders(message, headers) {
  const expected = modernHeaders(message);
  if (!expected || headers['mcp-protocol-version'] !== expected['mcp-protocol-version'] ||
      headers['mcp-method'] !== expected['mcp-method']) return false;
  if (!Object.hasOwn(expected, 'mcp-name')) return true;
  const raw = headers['mcp-name'];
  if (typeof raw !== 'string') return false;
  if (raw === expected['mcp-name']) return true;
  if (!raw.startsWith('=?base64?') || !raw.endsWith('?=')) return false;
  const encoded = raw.slice(9, -2);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) return false;
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return decoded === (message.method === 'resources/read' ? message.params.uri : message.params.name);
  } catch { return false; }
}

export async function freshToolApproval({ call, serverPin, requestPage }) {
  // A modern client can use a cached tools/list. Never use that cache to
  // authorize execution: obtain a complete listing on the actual upstream.
  const name = call?.params?.name;
  if (typeof name !== 'string' || !Object.hasOwn(serverPin.tools ?? {}, name)) return false;
  const pin = serverPin.tools[name];
  if (pin?.approved !== true) return false;
  const { collectToolPages } = await import('./tool-pages.js');
  const { toolHash, outputHash } = await import('./hash.js');
  const { annotationsEqual } = await import('./pins.js');
  const tools = await collectToolPages(async params => {
    const response = completeModern(await requestPage({
      ...params, _meta: call.params._meta,
    }));
    return response;
  });
  const matches = tools.filter(tool => tool?.name === name);
  return matches.length === 1 && toolHash(matches[0]) === pin.hash &&
    outputHash(matches[0]) === (pin.outputHash ?? null) &&
    (pin.annotations === undefined || annotationsEqual(pin.annotations, matches[0].annotations));
}
