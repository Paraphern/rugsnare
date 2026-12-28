import { protocolHeader } from './rpc-http.js';
import { createSessionGuard } from './task-guard.js';
import { prepareArgumentReview } from './argument-review.js';
import { createOutputReview } from './output-review.js';
import { validToolPage } from './tool-pages.js';
import { createReturnGuard, routeChanged } from './tool-return.js';
import { prepareTargets } from './targets.js';
import { catalogQuarantine } from './catalog-quarantine.js';
import { comparePresentation } from './presentation.js';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { URL } from 'node:url';
import {toolHash, canonicalJson} from './hash.js';
import { savePins, ensureServer, pinTool, compareTools } from './pins.js';
import { logEvent } from './events.js';
import { scanResult } from './results.js';
import { resolveAuth } from './auth.js';
import { canaryEnabled, appendTrace, capPayload } from './canary.js';
import { evaluateCall, loadPolicies } from './policies.js';
import { loadVault, substituteArgs, redactResult } from './vault.js';
import { prepareAccess, recheckAccess } from './access.js';
import { createCallEvidence, responseStatus } from './call-evidence.js';
import { rpcError, requestId, budgetError, policyError, quarantineDescription, label, upstreamError } from './diagnostics.js';
import { createRevocationGuard } from './revocations.js';

export function assertCredentialEndpoint(url, authConfig) {
  if (!authConfig || !Object.hasOwn(authConfig, 'url') ||
      (!authConfig.auth && !Object.keys(authConfig.headers ?? {}).length)) return;
  let matches = false;
  try { matches = new URL(authConfig.url).href === new URL(url).href; } catch { /* never echo credentials */ }
  if (!matches) throw new Error('Upstream credential mismatch. Match --url to the original HTTP entry for --name or supply a reviewed --config for this endpoint. No credentials were sent.');
}

export function assertSeparateToken(url, token, headers = {}) {
  if (!token) return;
  // The token is ASCII hex. Decode escaped bytes independently so an unrelated
  // malformed escape cannot suppress the check for the rest of the URL.
  const containsToken = value => String(value).includes(token) ||
    String(value).replace(/%([a-f0-9]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))).includes(token);
  if (containsToken(url) || Object.entries(headers).some(([k, v]) => containsToken(k) || containsToken(v))) {
    throw new Error('The local access token also appears in the upstream URL or headers. Use a separate credential for this proxy and check its environment variable.');
  }
}

/**
 * HTTP-based live proxy: sits between an MCP client and a remote HTTP MCP
 * server, inspecting all traffic in both directions.
 *
 *   Client → RugSnare proxy (localhost) → Remote MCP server
 *
 * Same integrity gate as the stdio proxy, on the shared persistent pin
 * store (.rugsnare/pins.json): pins and approvals survive proxy restarts,
 * and `rugsnare diff` / `rugsnare approve` see the same data.
 *
 * Usage: `rugsnare run --name myserver --url https://remote.example.com/mcp`
 * The proxy listens on a local port; point your MCP client at it.
 */

export function createHttpProxy({ name, targetUrl, authConfig = {}, mode = 'observe', config, cwd = process.cwd(), allowUnsignedPins = false, holdOnReturn = false, returnScope, argumentMode = 'off', accessProfile, approvalMaxAge, targetMode = 'off', reviewOutput = false, guardTasks = false, guardInstructions = false, cosmeticMode = 'strict', quarantineScope = 'tool', accessToken }) {
  if (typeof reviewOutput !== 'boolean') throw new Error('reviewOutput must be a boolean.');
  if (returnScope !== undefined) holdOnReturn = true;
  const access = prepareAccess({ cwd, server: name, mode, transport: 'http', accessProfile, approvalMaxAge, accessToken, allowUnsignedPins, targetMode, cosmeticMode, quarantineScope, holdOnReturn, returnScope, argumentMode, guardInstructions, guardTasks, endpoint: { url: targetUrl } });
  assertCredentialEndpoint(targetUrl, authConfig);
  const targetHeaders = resolveAuth(authConfig ?? {});
  assertSeparateToken(targetUrl, accessToken, targetHeaders);
  const pins = access.pins;
  const proxySessionId = crypto.randomUUID();
  const writeNotice = (s) => process.stderr.write(s + '\n');
  const targets = prepareTargets({cwd, server:name, mode, targetMode, pins, transport:'http', proxySessionId, endpoint:{url:targetUrl}, warn:writeNotice});
  function reportPresentation({tool, code, message}) {
    logEvent({kind:'description-review', server:name, tool, code, message, mode, cosmeticMode,
      transport:'http', proxySessionId}, cwd);
    writeNotice(`[rugsnare] ${label(name)}/${tool} [${code}] ${message}`);
  }
  const review = prepareArgumentReview({ cwd, server: name, mode, argumentMode, pins, transport: 'http',
    endpoint: { url: targetUrl }, accessProfile, allowUnsignedPins });
  const serverPin = ensureServer(pins, name, { url: targetUrl });
  const session = createSessionGuard({ guardInstructions, guardTasks, access, server: name,
    transport: 'http', cwd, proxySessionId, quarantineScope, requestPage: forward,
    checkTool(tool) {
      const call = { method: 'tools/call', params: { name: tool } };
      return catalogFailed || !declaredTools.has(tool) || quarantinedTools.has(tool) ||
        disabled.includes(tool) || returns.held(tool) || group?.reason(catalogSequence, appliedCatalog) ||
        returns.check(tool, catalogSequence, appliedCatalog) || returns.beforeDispatch(call) || lateCheck(call);
    },
  });
  const group = catalogQuarantine(quarantineScope, serverPin, reason =>
    logEvent({ kind: 'catalog-scope', server: name, transport: 'http', proxySessionId, reason }, cwd));
  let pinsDirty = false;
  const checkRevocation = createRevocationGuard(cwd, name);
  const lateCheck = guardTasks || guardInstructions || returnScope !== undefined || argumentMode === 'verified-read'
    ? msg => recheckAccess(msg, { checkRevocation, access, server: name, transport: 'http', mode, proxySessionId, cwd })
    : () => undefined;
  const approvedPinHash = tool => typeof tool === 'string' && Object.hasOwn(serverPin.tools, tool)
    && serverPin.tools[tool].approved === true ? serverPin.tools[tool].hash : null;
  const returns = createReturnGuard({ server: name, mode, transport: 'http', proxySessionId,
    cwd, approvedPinHash, writeNotice, holdOnReturn, returnScope, accessProfile, endpoint: { url: targetUrl }, serverPin });
  // Secret vault (v0.7): see src/vault.js - placeholders out, secrets scrubbed back
  const vault = loadVault(cwd);

  const evidence = createCallEvidence({ cwd, server: name, transport: 'http', mode, proxySessionId,
    accessProfile: access.profile, approvedPinHash,
    onResult: reviewOutput ? createOutputReview({ cwd, server: name, serverPin, transport: 'http',
      proxySessionId, writeNotice, vault }) : undefined,
  });

  // Parity with the stdio proxy: same policies loader, same loop detector
  const activePolicies = loadPolicies(cwd);
  const LOOP_THRESHOLD = Number.isInteger(config?.loopThreshold) ? config.loopThreshold : 5;
  let loopRun = { fingerprint: null, count: 0, alerted: false };

  // Per-session budgets + kill-switch (policies.budgets / policies.disabled, v0.8)
  const budgets = activePolicies?.budgets ?? null;
  const disabled = Array.isArray(activePolicies?.disabled) ? activePolicies.disabled : [];
  const callCounts = new Map();
  const budgetAlerted = new Set();

  // Canary capture (opt-in): HTTP is one request per POST, so correlation is
  // trivial - no pending-id map like the stdio proxy needs.
  const canary = canaryEnabled(config);

  // Keep the current listing across pages, never across independent catalogs.
  const quarantinedTools = new Set();
  const declaredTools = new Set();
  const undeclaredAlerted = new Set();
  let hasSeenToolsList = false;

  let catalogSequence = 0, appliedCatalog = 0;
  let catalogFailed = false;
  let nextCursor;
  let sessionId = null;
  let protocolVersion = protocolHeader();
  let handshakeGeneration = 0;
  function invalidateCatalog(order) {
    session?.invalidate();
    group?.invalidate();
    review.invalidate();
    returns.invalidate();
    appliedCatalog = order;
    catalogFailed = true;
    declaredTools.clear();
    nextCursor = undefined;
  }

  const alert = (status, tool, extra = {}) => {
    const msg = `[rugsnare] ${status}: ${label(name)}/${label(tool)}${extra.driftType ? ` (${extra.driftType})${extra.descriptionReview ? ' [' + extra.descriptionReview.kind + ']' : ''}` : ''}`;
    process.stderr.write(msg + '\n');
    logEvent({ kind: 'rugsnare.alert', status, server: name, tool, mode, ...extra }, cwd);
  };

  /**
   * Forward a request to the remote MCP server.
   */
  function forward(body, extraHeaders = {}) {
    const handshake = body?.method === 'initialize' ? ++handshakeGeneration : undefined;
    let tracker = null;
    return new Promise((resolve, reject) => {
      const u = new URL(targetUrl);
      const mod = u.protocol === 'https:' ? https : http;
      const reqHeaders = {
        'content-type': 'application/json',
        'accept': 'application/json, text/event-stream',
        ...targetHeaders,
        ...extraHeaders,
      };
      // A new handshake has no prior session id. Never let a custom header
      // override transport state through a different capitalization.
      for (const key of Object.keys(reqHeaders))
        if (['mcp-session-id','mcp-protocol-version'].includes(key.toLowerCase())) delete reqHeaders[key];
      reqHeaders['mcp-protocol-version'] = handshake === undefined
        ? protocolVersion : protocolHeader(body.params?.protocolVersion);
      if (handshake === undefined && sessionId) reqHeaders['mcp-session-id'] = sessionId;

      const req = mod.request(u, { method: 'POST', headers: reqHeaders, timeout: 30000 }, (res) => {
        const sid = res.headers['mcp-session-id'];
        const parts = [];
        let size = 0;
        let settled = false;
        const settle = (fn, value) => { if (!settled) { settled = true; fn(value); } };
        const accept = value => {
          if (body?.method && body.id !== undefined) {
            const status = responseStatus(value, body.id);
            if (!status || (status !== 'rpc-error' && (res.statusCode < 200 || res.statusCode >= 300))) {
              return settle(reject, new Error('Invalid upstream response'));
            }
          }
          if (session && handshake === undefined && sid && sid !== sessionId)
            return settle(reject, new Error('Unexpected upstream session'));
          if (handshake !== undefined && handshake !== handshakeGeneration) {
            return settle(reject, new Error('Superseded initialize response'));
          }
          if (!settled && handshake !== undefined && responseStatus(value, body.id) === 'result-received') {
            const nextVersion = protocolHeader(value.result?.protocolVersion);
            const nextId = sid ?? null;
            // Keep observations for a continuing session, clear them when
            // the peer switches identifiers, stateless mode or versions.
            if (nextId !== sessionId || nextVersion !== protocolVersion) {
              if (sessionId !== null || hasSeenToolsList) invalidateCatalog(++catalogSequence);
              else appliedCatalog = ++catalogSequence;
              sessionId = nextId;
              protocolVersion = nextVersion;
              review.invalidate();
              returns.newSession();
            }
          }
          settle(resolve, value);
        };
        res.on('data', chunk => {
          size += chunk.length;
          if (size <= 5 * 1024 * 1024) parts.push(chunk);
          else { settle(reject, new Error('response exceeds 5MB limit')); req.destroy(); }
        });
        res.on('aborted', () => settle(reject, new Error('response aborted')));
        res.on('error', err => settle(reject, err));
        res.on('end', () => {
          try {
            if (settled) return;
            if (res.statusCode === 202 && !size && body?.method && body.id === undefined) {
              return accept(undefined);
            }
            // Decode once so UTF-8 split between network chunks stays intact.
            const raw = Buffer.concat(parts, size).toString('utf8');
            const contentType = res.headers['content-type'] || '';
            if (contentType.includes('text/event-stream')) {
              // SSE: a stream may carry several events; take the one whose id
              // matches the request we sent (correlation, not "last line wins")
              const lines = raw.split('\n').filter((l) => l.startsWith('data:'));
              const wantId = body?.id;
              let fallback = null;
              for (const line of lines) {
                const json = line.slice(5).trim();
                if (!json) continue;
                const parsed = JSON.parse(json);
                // A server-initiated request may use the same ID in the other direction.
                if (parsed.id === wantId && (wantId === undefined || !Object.hasOwn(parsed, 'method'))) return accept(parsed);
                if (fallback === null) fallback = parsed;
              }
              if (wantId === undefined && fallback !== null) return accept(fallback);
              return settle(reject, new Error('SSE: no matching response id'));
            }
            const parsed = JSON.parse(raw);
            if (body?.id !== undefined && parsed?.id !== body.id) throw new Error('JSON-RPC response id mismatch');
            accept(parsed);
          } catch (e) { settle(reject, e); }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('forward timeout')); });
      req.write(JSON.stringify(body));
      req.end();
      tracker = evidence.dispatched(body);
    }).then(response => { evidence.finish(tracker, response); return response; },
      error => { evidence.finish(tracker, null); throw error; });
  }

  /**
   * Run the integrity gate over a tools/list result using the SHARED verdict
   * logic (compareTools): NEW pinned unapproved, DRIFT classified
   * BREAKING/COSMETIC/ANNOTATION through spec-default annotation semantics.
   */
  function inspectToolsList(tools, cursor, next, allowReview) {
    const verdicts = compareTools(serverPin, tools, toolHash);
    // compareTools emits live entries in input order, then missing names.
    for (const [i, v] of verdicts.entries()) {
      const tool = tools[i];
      if (tool && v.status !== 'NEW' && routeChanged(serverPin.tools[v.tool], tool)) {
        v.routeChanged = true;
        if (v.status === 'UNCHANGED') v.driftType = 'ROUTE';
        v.status = 'DRIFT';
        v.oldHash = serverPin.tools[v.tool].hash;
      }
      if (v.status === 'NEW') {
        pinTool(serverPin, tool, v.hash, { approved: false });
        // Keep unapproved tools in memory until the operator reviews them.
        pinsDirty = !access.signed;
        alert('NEW', v.tool, { hash: v.hash }); // alert in every mode: enforce quarantines, but the human must still hear it
      } else if (v.status === 'DRIFT') {
        alert('DRIFT', v.tool, {
          driftType: v.driftType,
          ...(v.routeChanged && { routeChanged: true }),
          ...(v.annotationsChanged && { annotationsChanged: true }),
          ...(v.outputSchemaChanged && { outputSchemaChanged: true }),
          ...(v.representation && { representation: v.representation }),
          ...(v.descriptionReview && { descriptionReview: v.descriptionReview }),
          oldHash: v.oldHash,
          hash: v.hash,
          oldDescription: v.oldDescription,
          newDescription: v.newDescription,
          schemaChanges: v.schemaChanges ?? [],
        });
      }
    }
    if (returns.page(verdicts, cursor, next, tools, allowReview)) {
      for (const v of verdicts) {
        if (v.status === 'REMOVED' && !(cursor && declaredTools.has(v.tool))) {
          alert('REMOVED', v.tool, { note: 'pinned tool vanished from tools/list' });
        }
      }
    }
    if (pinsDirty) {
      savePins(pins, cwd);
      pinsDirty = false;
    }
    return verdicts;
  }

  /**
   * Create the local HTTP server that the MCP client connects to.
   */
  const server = http.createServer((clientReq, clientRes) => {
    function reject(msg, error, status = 200, headers = {}) {
      const tool = label(msg?.params?.name);
      try { process.stderr.write(`[rugsnare] ${label(name)}/${tool} ${error.message}\n`); } catch {}
      if (clientRes.headersSent || clientRes.destroyed) return;
      clientRes.writeHead(status, { 'content-type': 'application/json', ...headers });
      clientRes.end(JSON.stringify({ jsonrpc: '2.0', id: requestId(msg), error }));
    }

    // CSRF guard (T-039 F-3): a browser page must not be able to drive the
    // local proxy. Same-origin loopback only; non-browser clients send no
    // Origin header at all and are unaffected.
    if (!access.authenticate(clientReq.headers.authorization)) {
      logEvent({ kind: 'access-auth-block', server: name, transport: 'http', proxySessionId, accessProfile: access.profile }, cwd);
      return reject(null, rpcError('access-auth-required'), 401, { 'www-authenticate': 'Bearer' });
    }
    const origin = clientReq.headers.origin;
    if (origin) {
      const localPort = clientReq.socket.localPort;
      const allowed = new Set([`http://localhost:${localPort}`, `http://127.0.0.1:${localPort}`]);
      if (!allowed.has(origin)) {
        logEvent({ kind: 'cross-origin-reject', server: name, origin: String(origin).slice(0, 100) }, cwd);
        return reject(null, rpcError('cross-origin-rejected'), 403);
      }
    }
    if (clientReq.method === 'GET') {
      // Health check / SSE endpoint - just 200
      clientRes.writeHead(200, { 'content-type': 'text/event-stream' });
      clientRes.write('data: {"jsonrpc":"2.0","method":"notifications/initialized"}\n\n');
      return;
    }

    let body = '';
    let bytes = 0;
    clientReq.setEncoding('utf8');
    clientReq.on('data', chunk => {
      bytes += Buffer.byteLength(chunk);
      if (bytes <= 5 * 1024 * 1024) body += chunk;
      else if (!clientRes.headersSent) reject(null, rpcError('request-too-large'), 413);
    });
    clientReq.on('end', async () => {
      if (clientRes.headersSent || clientRes.destroyed) return;
      let msg;
      try { msg = JSON.parse(body); }
      catch { return reject(null, rpcError('invalid-json'), 400); }
      if (!msg || typeof msg !== 'object') return reject(null, rpcError('invalid-request'), 400);
      let sending = false, order = 0, parent;
      const obsolete = () => order < appliedCatalog ||
        (parent !== undefined && (parent !== appliedCatalog || msg.params.cursor !== nextCursor));
      try {
        const revocation = checkRevocation(msg);
        const accessDenied = access.check(msg);
        if (accessDenied && !revocation) {
          logEvent({ kind: 'access-block', server: name, mode, transport: 'http', proxySessionId,
            accessProfile: access.profile, status: 'blocked', ...accessDenied }, cwd);
          return reject(msg, rpcError(accessDenied.reason));
        }
        if (revocation) {
          logEvent({ kind: 'revocation-block', server: name, mode, transport: 'http', proxySessionId, status: 'blocked',
            approvedPinHash: approvedPinHash(revocation.tool), ...revocation }, cwd);
          return reject(msg, rpcError(revocation.reason));
        }
        // JSON-RPC batch (T-039 F-1): the per-message gates never see inside
        // an array - reject outright in enforce, forward with a log in observe.
        if (Array.isArray(msg)) {
          if (mode === 'enforce') {
            logEvent({ kind: 'batch-reject', server: name, entries: msg.length }, cwd);
            return reject(msg, rpcError('batch-rejected'));
          }
          const stopped = msg.find(m => m?.method === 'tools/call' && disabled.includes(m.params?.name));
          if (stopped) {
            logEvent({ kind: 'kill-switch-block', server: name, tool: stopped.params.name, batch: true }, cwd);
            return reject(msg, rpcError('tool-disabled'));
          }
          logEvent({ kind: 'batch-forward', server: name, entries: msg.length }, cwd);
        }

        const token = session?.begin(msg);
        if (token?.error) return reject(msg, token.error);
        // Call policies + loop detector - same enforcement as the stdio proxy.
        // A blocked call is answered directly to the client; the remote never sees it.
        if (msg.method === 'tools/call') {
          if (typeof msg.params?.name !== 'string' || !msg.params.name) {
            return reject(msg, rpcError('invalid-request', {
              action: 'Supply a non-empty tool name in params.name.',
            }), 400);
          }
          // Fail-closed for unknown-in-session names (REVIEW T-031 / T-034);
          // T-039 F-2: own-property lookups only - proto names must not
          // resolve through Object.prototype.
          const groupReason = group?.reason(catalogSequence, appliedCatalog);
          if (groupReason) {
            logEvent({ kind: 'quarantine-call-block', server: name, tool: msg.params.name, reason: groupReason }, cwd);
            return reject(msg, rpcError(groupReason));
          }
          review.observe(msg);
          if (returns.held(msg.params.name)) {
            const tool = msg.params.name;
            const reason = declaredTools.has(tool) ? 'tool-returned' : 'tool-absent';
            logEvent({ kind: 'quarantine-call-block', server: name, tool, reason }, cwd);
            return reject(msg, rpcError(reason, returnScope === undefined ? {} : {
              action: 'Use rugsnare returns list, review the current definition with returns review, then restart.',
            }));
          }
          if (mode === 'enforce' && (
            catalogFailed || quarantinedTools.has(msg.params.name)
            || (Object.hasOwn(serverPin.tools, msg.params.name) && serverPin.tools[msg.params.name].approved === false)
            || (!hasSeenToolsList && !Object.hasOwn(serverPin.tools, msg.params.name))
          )) {
            const tool = msg.params.name;
            const reason = catalogFailed ? 'catalog-unavailable' : disabled.includes(tool) ? 'tool-disabled'
              : approvedPinHash(tool) ? 'contract-changed' : 'tool-unapproved';
            logEvent({ kind: 'quarantine-call-block', server: name, tool, reason }, cwd);
            return reject(msg, rpcError(reason));
          }

          if (LOOP_THRESHOLD > 0) {
            const fingerprint = crypto.createHash('sha256')
              .update(msg.params.name + '|' + canonicalJson(msg.params.arguments ?? {}))
              .digest('hex').slice(0, 16);
            if (fingerprint === loopRun.fingerprint) {
              loopRun.count += 1;
              if (loopRun.count >= LOOP_THRESHOLD && !loopRun.alerted) {
                loopRun.alerted = true; // one alert per stuck run, not per call
                process.stderr.write(`[rugsnare] LOOP-SUSPECTED: ${label(name)}/${label(msg.params.name)} called ${loopRun.count}x with identical arguments and no other tool in between. Check the client for a loop.\n`);
                logEvent({ kind: 'loop-suspected', server: name, tool: msg.params.name, count: loopRun.count, threshold: LOOP_THRESHOLD }, cwd);
              }
            } else {
              loopRun = { fingerprint, count: 1, alerted: false };
            }
          }

          // own-property only (T-039 F-2): proto names must not resolve
          const toolPin = Object.hasOwn(serverPin.tools, msg.params.name) ? serverPin.tools[msg.params.name] : undefined;
          const policyResult = evaluateCall(
            { toolName: msg.params.name, arguments: msg.params.arguments, description: toolPin?.description ?? '' },
            activePolicies
          );
          const approvalNeeded = policyResult.requiresApproval.length > 0 && mode === 'enforce';
          if (!policyResult.allowed || approvalNeeded) {
            logEvent({ kind: 'policy-block', server: name, tool: msg.params.name, blocked: policyResult.blocked, approval: policyResult.requiresApproval }, cwd);
            return reject(msg, policyError(policyResult.blocked, policyResult.requiresApproval));
          }
          if (policyResult.pii) {
            logEvent({ kind: 'pii-detected', server: name, tool: msg.params.name, hits: policyResult.pii.hits }, cwd);
          }

          // kill-switch: disabled tools never run, in ANY mode
          if (disabled.includes(msg.params.name)) {
            logEvent({ kind: 'kill-switch-block', server: name, tool: msg.params.name }, cwd);
            return reject(msg, rpcError('tool-disabled'));
          }

          // Undeclared tool detection: the tool was never in tools/list but the
          // agent is calling it - progressive-discovery surface. Runs AFTER
          // kill-switch and policies (those have more specific messages).
          if (hasSeenToolsList && !declaredTools.has(msg.params.name)) {
            if (mode === 'enforce') {
              logEvent({ kind: 'undeclared-tool-block', server: name, tool: msg.params.name, note: 'tool not in tools/list' }, cwd);
              return reject(msg, rpcError(approvedPinHash(msg.params.name) ? 'tool-absent' : 'tool-undeclared'));
            }
            if (!undeclaredAlerted.has(msg.params.name)) {
              undeclaredAlerted.add(msg.params.name);
              process.stderr.write(`[rugsnare] UNDECLARED TOOL (observe): ${label(name)}/${label(msg.params.name)} - absent from tools/list (possible progressive discovery). Check the server catalog. This check is advisory.\n`);
              logEvent({ kind: 'undeclared-tool', server: name, tool: msg.params.name, note: 'progressive-discovery surface' }, cwd);
            }
          }

          const catalogBlock = returns.check(msg.params.name, catalogSequence, appliedCatalog);
          if (catalogBlock) return reject(msg, catalogBlock);

          // per-session budget: observe warns once past the cap, enforce blocks
          if (budgets && Number.isInteger(budgets[msg.params.name])) {
            const cap = budgets[msg.params.name];
            const n = (callCounts.get(msg.params.name) ?? 0) + 1;
            callCounts.set(msg.params.name, n);
            if (n > cap) {
              if (mode === 'enforce') {
                logEvent({ kind: 'budget-block', server: name, tool: msg.params.name, cap, call: n }, cwd);
                return reject(msg, budgetError(cap, n));
              }
              if (!budgetAlerted.has(msg.params.name)) {
                budgetAlerted.add(msg.params.name);
                process.stderr.write(`[rugsnare] BUDGET EXCEEDED (observe): ${label(name)}/${label(msg.params.name)} past cap ${cap} - call #${n}. Check the calling loop. This limit is advisory in observe mode.\n`);
                logEvent({ kind: 'budget-exceeded', server: name, tool: msg.params.name, cap, call: n }, cwd);
              }
            }
          }
        }

        // Canary snapshot of the PLACEHOLDER args (P0 fix, review 28): taken
        // BEFORE vault substitution - the corpus must never hold real secrets.
        // The stdio proxy does the same by capturing at the top of the branch.
        const canaryArgs = canary && msg.method === 'tools/call' && msg.params
          ? structuredClone(msg.params.arguments ?? null)
          : null;

        // Vault substitution is the LAST step before the wire (policy and
        // loop detection above saw the placeholder form)
        if (vault && msg.method === 'tools/call' && msg.params) {
          const { args, used } = substituteArgs(msg.params.arguments, vault);
          if (used.length > 0) {
            msg.params.arguments = args;
            logEvent({ kind: 'vault-substitute', server: name, tool: msg.params.name, names: used }, cwd); // names, never values
          }
        }

        const t0 = canary && msg.method === 'tools/call' ? Date.now() : 0;
        const checkError = review.check(msg, catalogSequence, appliedCatalog) || returns.beforeDispatch(msg) || lateCheck(msg);
        if (checkError) return reject(msg, checkError);
        const targetError = targets.check(msg);
        if (targetError) return reject(msg, targetError);
        const listing = msg.method === 'tools/list';
        if (listing && requestId(msg) === null) return reject(msg, rpcError('invalid-request', {
          action: 'Use a string or numeric request ID for tools/list.',
        }), 400);
        if (listing) {
          review.invalidate();
          if (msg.params?.cursor == null) { returns.begin(); session?.invalidate(); }
          order = ++catalogSequence;
          if (msg.params?.cursor != null) parent = appliedCatalog;
        }
        sending = true;
        const response = await forward(msg);
        if (response === undefined) {
          clientRes.writeHead(202);
          clientRes.end();
          return;
        }

        const guardError = session?.finish(token, response);
        if (guardError) return reject(msg, guardError);
        if (token?.task) {
          const block = await session.verifyResult(token) || session.release(token);
          if (block) return reject(msg, block);
        }
        // Vault redaction BEFORE canary capture and result inspection - and
        // errors are scrubbed too: a server echoing the secret in an error
        // message must not leak it into the corpus or the model (review 28, P1)
        if (vault && (msg.method === 'tools/call' || token?.task)) {
          if (response?.result) {
            const { result: scrubbed, redacted } = redactResult(response.result, vault);
            if (redacted.length > 0) {
              response.result = scrubbed;
              logEvent({ kind: 'vault-redact', server: name, requestId: msg.id, names: redacted }, cwd);
            }
          }
          if (response?.error) {
            const { result: scrubbedErr, redacted } = redactResult(response.error, vault);
            if (redacted.length > 0) {
              response.error = scrubbedErr;
              logEvent({ kind: 'vault-redact', server: name, requestId: msg.id, names: redacted, in: 'error' }, cwd);
            }
          }
        }
        // Only a correlated tools/list reply may change the catalog. In
        // particular a tool result can contain ordinary data named "tools".
        if (listing && obsolete()) {
          return reject(msg, rpcError('catalog-unavailable', {
            message: 'A newer listing superseded this response or the page cursor no longer matches.',
            action: 'Refresh tools/list from the first page before trying again.',
          }));
        }
        if (listing && response?.error) {
          session?.invalidate();
          group?.invalidate();
          review.invalidate();
          returns.failed();
          nextCursor = undefined;
          appliedCatalog = order;
        }
        if (listing && !response?.error) {
          const cursor = msg.params?.cursor;
          const next = response.result?.nextCursor;
          if (responseStatus(response, msg.id) !== 'result-received' || !validToolPage(response.result) ||
              (next != null && (typeof next !== 'string' || !next || next === cursor)) ||
              response.result.tools.some(t => typeof t?.name !== 'string' || !t.name ||
                (Object.hasOwn(t, 'description') && typeof t.description !== 'string') ||
                !t.inputSchema || typeof t.inputSchema !== 'object' || Array.isArray(t.inputSchema))) {
            invalidateCatalog(order);
            return reject(msg, rpcError('catalog-unavailable', {
              message: 'The server returned an invalid tool catalog.',
              action: 'Check the names, input schemas and paging cursor in tools/list, then request a fresh catalog.',
            }), 502);
          }
          if (order === catalogSequence) session?.page(response.result, cursor);
          if (cursor == null && next == null && order === catalogSequence) {
            response.result.tools = review.prepare(response.result.tools);
          } else review.invalidate();
          comparePresentation(response.result, serverPin, cosmeticMode, reportPresentation);
          const tools = response.result.tools;
          const verdicts = inspectToolsList(tools, cursor, next, order === catalogSequence);
          group?.page(tools, cursor, next);
          if (!cursor) {
            declaredTools.clear();
            quarantinedTools.clear();
          }
          nextCursor = response.result.nextCursor;
          appliedCatalog = order;
          catalogFailed = false;
          hasSeenToolsList = true;
          for (const tool of tools) declaredTools.add(tool.name);
          if (mode === 'enforce') {
            const allowed = new Set(
              verdicts
                .filter((v) => v.status === 'UNCHANGED' && serverPin.tools[v.tool]?.approved === true)
                .map((v) => v.tool)
            );
            // Quarantine by name if ANY definition is disallowed, so an
            // unchanged duplicate cannot override a conflicting definition.
            for (const v of verdicts) {
              if (v.status !== 'UNCHANGED' || serverPin.tools[v.tool]?.approved !== true ||
                  quarantinedTools.has(v.tool)) allowed.delete(v.tool);
            }
            const blocked = verdicts.filter(v => v.status !== 'REMOVED' && !allowed.has(v.tool));
            for (const t of tools) {
              if (returns.held(t.name) && allowed.delete(t.name)) blocked.push({ tool: t.name, status: 'RETURNED' });
            }
            // kill-switch: disabled tools are hidden from the contract too
            for (const t of tools) {
              if (allowed.has(t.name) && disabled.includes(t.name)) {
                allowed.delete(t.name);
                blocked.push({ tool: t.name, status: 'DISABLED' });
              }
            }
            for (const t of tools) {
              if (allowed.has(t.name)) quarantinedTools.delete(t.name);
              else quarantinedTools.add(t.name);
            }
            if (blocked.length > 0) {
              response.result.tools = [
                ...tools.filter((t) => allowed.has(t.name)),
                {
                  name: 'rugsnare_alert',
                  description: quarantineDescription(blocked),
                  inputSchema: { type: 'object', properties: {} },
                },
              ];
              logEvent({ kind: 'quarantine', server: name, blocked: blocked.map((v) => ({ tool: v.tool, status: v.status })) }, cwd);
            }
          }
        }

        // Canary capture (opt-in): server identity from the handshake, and
        // every tools/call id-correlated with ITS response (same POST).
        // args come from the pre-substitution snapshot - placeholders only.
        if (canary) {
          if (msg.method === 'initialize' && response?.result?.serverInfo) {
            appendTrace({ kind: 'server-info', server: name, serverInfo: response.result.serverInfo }, cwd);
          }
          if (msg.method === 'tools/call' && msg.id !== undefined) {
            const ok = !response?.error;
            const { payload, truncated } = capPayload(ok ? response?.result : response?.error);
            appendTrace(
              { kind: 'call-trace', server: name, tool: msg.params?.name, args: canaryArgs, ok, [ok ? 'result' : 'error']: payload, truncated, ms: t0 ? Date.now() - t0 : 0 },
              cwd
            );
          }
        }

        // Result inspection on tool-call responses (advisory-only: log + alert, never block)
        if (response?.result && (msg.method === 'tools/call' || token?.task)) {
          const resultScan = scanResult(response.result, { threshold: config?.resultThreshold });
          if (resultScan.advisory) {
            process.stderr.write(`[rugsnare] RESULT-INJECTION-SUSPECTED: response to ${msg.method} scored ${resultScan.score} (${resultScan.signals.map((s) => s.id).join(',')})\n`);
            logEvent({ kind: 'result-advisory', server: name, tool: msg.params?.name, score: resultScan.score, signals: resultScan.signals.map((s) => s.id) }, cwd);
          }
        }

        clientRes.writeHead(200, { 'content-type': 'application/json' });
        clientRes.end(JSON.stringify(response));
      } catch (err) {
        // An upstream write may have taken effect even when the response
        // was unreadable. Never reflect exceptions, request bodies or URLs.
        if (order && !obsolete()) invalidateCatalog(order);
        const error = sending ? upstreamError(err) : rpcError('proxy-fail-closed');
        logEvent({ kind: 'proxy-error', server: name, transport: 'http', ...error.data }, cwd);
        reject(msg, error, sending ? 502 : 500);
      }
    });
  });

  return { server, forward, serverPin };
}

/**
 * Start the HTTP proxy. opts.port pins the listen port (wrap mode needs a
 * deterministic port written into the client config); default 0 = random.
 */
export function startHttpProxy(opts) {
  const port = Number.isInteger(opts.port) ? opts.port : 0;
  return new Promise((resolve, reject) => {
    const { server } = createHttpProxy(opts);
    const onError = (e) => reject(new Error(
      e.code === 'EADDRINUSE'
        ? `port ${port} is already in use - another RugSnare proxy (or app) holds it. Re-run wrap to pick a fresh port.`
        : String(e?.message ?? e)
    ));
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', onError);
      const actual = server.address().port;
      resolve({ server, port: actual, url: `http://127.0.0.1:${actual}/mcp` });
    });
  });
}
