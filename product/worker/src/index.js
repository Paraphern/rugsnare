// Hosted rugsnare MCP server — Cloudflare Worker edition.
//
// Faithful port of product/src/mcp-server.js (rugsnare 1.5.0): the same two
// read-only tools and dual-era lifecycle (2025-06-18 / 2026-07-28),
// the same tool contracts. Exists so the Dominion Observatory join pair has a
// public HTTPS endpoint to capture (issue #6): rugsnare pins what this surface
// should be; Dominion's signed capture records what it actually serves.
//
// Transport: MCP streamable HTTP, POST JSON responses (no SSE, no auth, no
// redirects — exactly what an anonymous prober supports). No state, no writes,
// no telemetry. The one outbound call is the public drift-feed on GitHub raw,
// made only when an agent explicitly calls drift_feed_status.

const VERSION = '1.5.0'; // keep in sync with product/package.json
const DRIFT_FEED_URL = 'https://raw.githubusercontent.com/Paraphern/rugsnare/main/drift-feed/latest-snapshot.json';

// Modern wire protocol. Keep this block identical across the three server builds.
// The legacy lifecycle and the tool contract definitions remain unchanged.
const MODERN = '2026-07-28';
const LEGACY = '2025-06-18';
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
const META_SERVER = 'io.modelcontextprotocol/serverInfo';
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isModern = msg => msg?.method === 'server/discover' ||
  (isObject(msg?.params?._meta) && Object.hasOwn(msg.params._meta, META_VERSION));

function protocolError(msg, code, message, data) {
  return { jsonrpc: '2.0', id: msg?.id ?? null, error: {
    code, message, ...(data === undefined ? {} : { data }),
  } };
}

async function modernResponse(msg, version) {
  if (!isObject(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' ||
      (typeof msg.id !== 'string' && !Number.isSafeInteger(msg.id))) {
    return protocolError(msg, -32600, 'Invalid request');
  }
  const meta = msg.params?._meta;
  if (!isObject(meta) || typeof meta[META_VERSION] !== 'string') {
    return protocolError(msg, -32602, 'Missing protocol version in request metadata');
  }
  if (meta[META_VERSION] !== MODERN) {
    return protocolError(msg, -32022, 'Unsupported protocol version', {
      supported: [MODERN, LEGACY], requested: meta[META_VERSION],
    });
  }
  if (!isObject(meta[META_CAPABILITIES])) {
    return protocolError(msg, -32602, 'Missing or invalid client capabilities');
  }
  const result = payload => ({
    jsonrpc: '2.0', id: msg.id, result: {
      ...payload, resultType: 'complete',
      _meta: { [META_SERVER]: { name: 'rugsnare', version } },
    },
  });
  const noCache = { ttlMs: 0, cacheScope: 'private' };
  switch (msg.method) {
    case 'server/discover':
      return result({ supportedVersions: [MODERN, LEGACY], capabilities: { tools: {} }, ...noCache });
    case 'ping':
      return result({});
    case 'tools/list':
      if (msg.params.cursor !== undefined) return protocolError(msg, -32602, 'Invalid cursor');
      return result({ tools: TOOLS, ...noCache });
    case 'tools/call': {
      const { name, arguments: args = {} } = msg.params;
      if (!isObject(args)) return protocolError(msg, -32602, 'Invalid tool arguments');
      if (name === 'pins_report') return result(pinsReport());
      if (name !== 'drift_feed_status') return protocolError(msg, -32602, 'Unknown tool');
      if (args.server !== undefined && typeof args.server !== 'string') {
        return protocolError(msg, -32602, 'server must be a string');
      }
      try { return result(await driftFeedStatus(args)); }
      catch { return protocolError(msg, -32603, 'Drift feed request failed'); }
    }
    default:
      return protocolError(msg, -32601, 'Method not found');
  }
}
// End modern wire protocol.

const TOOLS = [
  {
    name: 'drift_feed_status',
    description: 'Report the current versions and contract-change events of popular MCP servers, from the public RugSnare drift-feed (daily scans). Optional filter by server name.',
    inputSchema: {
      type: 'object',
      properties: { server: { type: 'string', description: 'Server name to filter by (e.g. server-filesystem). Omit for all.' } },
    },
  },
  {
    name: 'pins_report',
    description: 'Report the RugSnare pin store of this project: which MCP servers are pinned, how many tools are approved, unapproved, or shadowed across servers. Read-only.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function jsonRpc(id, result) {
  return { jsonrpc: '2.0', id, result };
}
function jsonRpcErr(id, message) {
  return { jsonrpc: '2.0', id, error: { code: -32000, message } };
}

// Outbound guard (parity with product/src/mcp-server.js assertSafeUrl): the only outbound
// target is a constant; the guard exists so any future edit keeps that invariant.
function assertSafeUrl(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '[::1]') return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
  return true;
}

async function driftFeedStatus(args) {
  let data = null;
  try {
    if (!assertSafeUrl(DRIFT_FEED_URL)) throw new Error('drift-feed URL failed the outbound guard');
    const res = await fetch(DRIFT_FEED_URL, { headers: { 'user-agent': 'rugsnare-mcp-worker/' + VERSION } });
    if (res.ok) data = await res.json();
  } catch { /* offline upstream - same wording as the local server */ }
  if (!data) {
    return { content: [{ type: 'text', text: 'drift-feed unavailable (offline or upstream moved). See https://github.com/Paraphern/rugsnare/tree/main/drift-feed' }] };
  }
  const names = Object.keys(data).filter((n) => !args?.server || n.includes(args.server));
  const lines = names.map((n) => {
    const s = data[n];
    const events = Array.isArray(s.recentEvents) ? s.recentEvents.slice(0, 5) : [];
    return `${n}: v${s.version}, ${Array.isArray(s.tools) ? s.tools.length : '?'} tools` + (events.length ? `; recent: ${events.join('; ')}` : '');
  });
  return { content: [{ type: 'text', text: lines.length ? lines.join('\n') : 'no matching server in the feed' }] };
}

function pinsReport() {
  // A hosted instance has no surrounding project, so this is the exact reply
  // the local server gives when run outside a pinned project.
  return { content: [{ type: 'text', text: 'No pin store in this project yet. Run `rugsnare scan` to baseline the MCP servers in use.' }] };
}

// Standard routing headers are checked against the JSON-RPC body before dispatch.
function decodeName(value) {
  if (value === null) return null;
  if (!value.startsWith('=?base64?') || !value.endsWith('?=')) return value;
  const encoded = value.slice(9, -2);
  try {
    const bytes = atob(encoded);
    if (btoa(bytes) !== encoded) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes, c => c.charCodeAt(0)));
  } catch { return null; }
}

function validateModernHeaders(msg, headers) {
  if (headers.get('mcp-protocol-version') !== msg?.params?._meta?.[META_VERSION] ||
      headers.get('mcp-method') !== msg?.method) return false;
  const named = { 'tools/call': 'name', 'prompts/get': 'name', 'resources/read': 'uri' };
  if (Object.hasOwn(named, msg.method)) {
    const name = msg.params?.[named[msg.method]];
    if (typeof name !== 'string' || decodeName(headers.get('mcp-name')) !== name) return false;
  }
  return true;
}

async function handleMessage(msg, env) {
  if (msg.id === undefined) return null; // notification - nothing to answer
  if (msg.method === 'initialize') {
    return jsonRpc(msg.id, {
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'rugsnare', version: VERSION },
    });
  }
  if (msg.method === 'tools/list') {
    return jsonRpc(msg.id, { tools: TOOLS });
  }
  if (msg.method === 'tools/call') {
    const name = msg.params?.name;
    const args = msg.params?.arguments ?? {};
    if (name === 'drift_feed_status') {
      try { return jsonRpc(msg.id, await driftFeedStatus(args)); }
      catch (e) { return jsonRpcErr(msg.id, String(e).slice(0, 200)); }
    }
    if (name === 'pins_report') return jsonRpc(msg.id, pinsReport());
    return jsonRpcErr(msg.id, `unknown tool: ${name}`);
  }
  return jsonRpcErr(msg.id, `method not found: ${msg.method}`);
}

export default {
  async fetch(request, env) {
    if (request.headers.has('origin')) return new Response('Origin not allowed', { status: 403 });
    const url = new URL(request.url);
    if (request.method === 'POST' && (url.pathname === '/' || url.pathname === '/mcp')) {
      let body;
      try { body = await request.json(); } catch {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }), {
          status: 400, headers: { 'content-type': 'application/json' },
        });
      }
      // Modern HTTP has no sessions and accepts exactly one request per POST.
      const modernHeader = request.headers.get('mcp-protocol-version');
      const modern = (modernHeader !== null && modernHeader !== LEGACY && modernHeader !== '2025-11-25' && modernHeader !== '2025-03-26') ||
        request.headers.has('mcp-method') || request.headers.has('mcp-name') ||
        (Array.isArray(body) ? body.some(isModern) : isModern(body));
      if (modern) {
        const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
        const send = (payload, status) => new Response(JSON.stringify(payload), { status, headers });
        if (Array.isArray(body) || !isObject(body)) return send(protocolError(null, -32600, 'Invalid request'), 400);
        if (!validateModernHeaders(body, request.headers)) {
          return send(protocolError(body, -32020, 'Header mismatch'), 400);
        }
        const out = await modernResponse(body, VERSION);
        const status = out.error?.code === -32601 ? 404 :
          ([-32022, -32600, -32602].includes(out.error?.code) ? 400 : 200);
        return send(out, status);
      }
      const isBatch = Array.isArray(body);
      const replies = [];
      for (const msg of isBatch ? body : [body]) {
        const reply = await handleMessage(msg, env);
        if (reply) replies.push(reply);
      }
      if (!replies.length) return new Response(null, { status: 202 }); // notifications only
      const out = isBatch ? replies : replies[0];
      const headers = { 'content-type': 'application/json' };
      // session handshake: an anonymous prober may offer a session id; accept and echo it
      const sid = request.headers.get('mcp-session-id');
      if (sid) headers['mcp-session-id'] = sid;
      return new Response(JSON.stringify(out), { headers });
    }
    // GET: MCP streamable HTTP uses GET for server-initiated SSE, which this
    // endpoint does not produce. Answer with 405 like the local server would
    // refuse an unsupported transport.
    return new Response('rugsnare MCP endpoint: POST JSON-RPC to /mcp', {
      status: 405,
      headers: { 'content-type': 'text/plain', allow: 'POST' },
    });
  },
};
