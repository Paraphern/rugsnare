import { createSessionGuard } from './task-guard.js';
import { schemaEquivalence } from './schema-equivalence.js';
import { prepareArgumentReview } from './argument-review.js';
import { createOutputReview } from './output-review.js';
import { validToolPage } from './tool-pages.js';
import { createReturnGuard, routeChanged } from './tool-return.js';
import { prepareTargets } from './targets.js';
import { catalogQuarantine } from './catalog-quarantine.js';
import { comparePresentation } from './presentation.js';
import { describeTextChange } from './description-review.js';
import readline from 'node:readline';
import crypto from 'node:crypto';
import {toolHash, schemaHash as computeSchemaHash, outputHash as computeOutputHash, short, canonicalJson} from './hash.js';
import { pinTool, savePins, ensureServer, detectShadows, annotationsEqual } from './pins.js';
import { logEvent } from './events.js';
import { sendAlert, queueAlert } from './alerts.js';
import { evaluateCall, loadPolicies as loadPoliciesForProxy } from './policies.js';
import { canaryEnabled, appendTrace, capPayload, MAX_PENDING } from './canary.js';
import { scanResult, resultSummary } from './results.js';
import { loadVault, substituteArgs, redactResult } from './vault.js';
import { prepareAccess, recheckAccess } from './access.js';
import { createCallEvidence, responseStatus } from './call-evidence.js';
import { rpcError, requestId, budgetError, policyError, quarantineDescription, label } from './diagnostics.js';
import { createRevocationGuard } from './revocations.js';

/**
 * The RugSnare live proxy (v0.2): the integrity gate between an MCP client
 * and one stdio server. Process spawning is deliberately NOT done here -
 * the proxy receives already-created stdio streams ({ stdin, stdout,
 * stderr, onExit }) from the caller. See `rugsnare run` in cli.js.
 *
 * Behavior on a tools/list response:
 *  - observe mode: pass through untouched; alert on DRIFT and NEW
 *  - enforce mode: DRIFT and unapproved NEW tools are stripped from the
 *    response and replaced by a `rugsnare_alert` tool explaining why
 * Every tools/call is logged (tool name + timestamp; args only if opted in).
 */

export function createProxy({ name, server, streams, mode = 'observe', config, cwd = process.cwd(), allowUnsignedPins = false, holdOnReturn = false, returnScope, argumentMode = 'off', accessProfile, approvalMaxAge, targetMode = 'off', reviewOutput = false, guardTasks = false, guardInstructions = false, cosmeticMode = 'strict', quarantineScope = 'tool', accessToken, endpoint, writeOut = (s) => process.stdout.write(s + '\n'), writeErr = (s) => process.stderr.write(s + '\n') }) {
  if (typeof reviewOutput !== 'boolean') throw new Error('reviewOutput must be a boolean.');
  if (returnScope !== undefined) holdOnReturn = true;
  const requireParsedCall = guardTasks || guardInstructions || quarantineScope === 'catalog' || targetMode === 'enforce' || argumentMode === 'verified-read' || returnScope !== undefined;
  const access = prepareAccess({ cwd, server: name, mode, transport: 'stdio', accessProfile, approvalMaxAge, accessToken, allowUnsignedPins, targetMode, cosmeticMode, quarantineScope, holdOnReturn, returnScope, argumentMode, guardInstructions, guardTasks, endpoint });
  const pins = access.pins;
  const proxySessionId = crypto.randomUUID();
  const writeNotice = writeErr;
  const targets = prepareTargets({cwd, server:name, mode, targetMode, pins, transport:'stdio', proxySessionId, endpoint, warn:writeNotice});
  function reportPresentation({tool, code, message}) {
    logEvent({kind:'description-review', server:name, tool, code, message, mode, cosmeticMode,
      transport:'stdio', proxySessionId}, cwd);
    writeNotice(`[rugsnare] ${label(name)}/${tool} [${code}] ${message}`);
  }
  const review = prepareArgumentReview({ cwd, server: name, mode, argumentMode, pins, transport: 'stdio',
    endpoint, accessProfile, allowUnsignedPins });
  const serverPin = ensureServer(pins, name, null);
  const session = createSessionGuard({ guardInstructions, guardTasks, access, server: name,
    transport: 'stdio', cwd, proxySessionId, quarantineScope, requestPage: requestTaskPage,
    checkTool(tool) {
      const call = { method: 'tools/call', params: { name: tool } };
      return refreshFailed || refresh || (snapshot && !snapshot.has(tool)) ||
        catalogFailed || !declaredTools.has(tool) || quarantinedTools.has(tool) ||
        disabled.includes(tool) || returns.held(tool) || group?.reason(generation, appliedGeneration) ||
        returns.check(tool, generation, appliedGeneration) || returns.beforeDispatch(call) || lateCheck(call);
    },
  });
  const group = catalogQuarantine(quarantineScope, serverPin, reason =>
    logEvent({ kind: 'catalog-scope', server: name, transport: 'stdio', proxySessionId, reason }, cwd));
  const activePolicies = loadPoliciesForProxy(cwd);
  let pinsDirty = false;
  const checkRevocation = createRevocationGuard(cwd, name);
  const lateCheck = guardTasks || guardInstructions || returnScope !== undefined || argumentMode === 'verified-read'
    ? msg => recheckAccess(msg, { checkRevocation, access, server: name, transport: 'stdio', mode, proxySessionId, cwd })
    : () => undefined;
  const approvedPinHash = tool => typeof tool === 'string' && Object.hasOwn(serverPin.tools, tool)
    && serverPin.tools[tool].approved === true ? serverPin.tools[tool].hash : null;
  const returns = createReturnGuard({ server: name, mode, transport: 'stdio', proxySessionId,
    cwd, approvedPinHash, writeNotice, holdOnReturn, returnScope, accessProfile, endpoint, serverPin });
  // Secret vault (v0.7): placeholders go out, secrets come back scrubbed.
  // The model writes {{VAULT:name}}; logging/canary/policies all operate on
  // the PLACEHOLDER form - only the bytes on the wire to the server change.
  const vault = loadVault(cwd);

  const evidence = createCallEvidence({ cwd, server: name, transport: 'stdio', mode, proxySessionId,
    accessProfile: access.profile, approvedPinHash,
    onResult: reviewOutput ? createOutputReview({ cwd, server: name, serverPin, transport: 'stdio',
      proxySessionId, writeNotice, vault }) : undefined,
    onCorrelationLost() {
      writeErr('[rugsnare] A request ID was reused or the session exceeded 4096 IDs. ' +
        'RugSnare can no longer match calls to replies reliably. Reconnect with unique IDs. Verify outstanding operations before retrying.');
    },
  });

  // Canary capture (opt-in, see src/canary.js): id-correlated request/response
  // pairs + serverInfo sniffed from the initialize handshake.
  const canary = canaryEnabled(config);
  const pendingCalls = canary ? new Map() : null; // id -> { tool, args, t0 }
  let serverInfoSeen = false;

  // Undeclared tool detection (v1.0.x): tools that appear in tools/call but
  // were NEVER listed in tools/list. Progressive-discovery servers (Bitget,
  // etc.) hide most of their surface behind discover()/meta-tools - the agent
  // calls tools the user never saw or approved. This catches that gap.
  // Activated only AFTER the first tools/list response (before that we don't
  // know what's declared, so we can't judge).
  const quarantinedTools = new Set();
  const declaredTools = new Set(); // tool names seen in tools/list responses
  const undeclaredAlerted = new Set(); // one advisory per undeclared tool name
  let hasSeenToolsList = false;
  // Only an answer to a pending tools/list can change the catalog. A tool
  // may legitimately return its own "tools" array as application data.
  const listings = new Map();
  let generation = 0;
  let appliedGeneration = 0;
  let catalogFailed = false;
  let nextCursor;
  const validTool = t => t && typeof t.name === 'string' && t.name.length > 0
    && (t.description === undefined || typeof t.description === 'string')
    && t.inputSchema && typeof t.inputSchema === 'object' && !Array.isArray(t.inputSchema);

  // After invalidation only our own complete, current snapshot can grant
  // access. A delayed host response must never reopen a quarantined name.
  const prefix = 'rugsnare-refresh-' + crypto.randomUUID() + '-';
  const privateId = id => typeof id === 'string' && id.startsWith(prefix);
  let snapshot = null;
  let refreshFailed = false;
  let refresh = null;
  let sequence = 0;
  // The task verifier uses its own correlated reads and never publishes these
  // private pages to the client or treats them as a new authorization.
  const taskReads = new Map();
  const pendingGuards = new Set();
  function requestTaskPage(request) {
    return new Promise((resolve, rejectRead) => {
      if (finished || streams.server.stdin.writableEnded || taskReads.size >= 64)
        return rejectRead(new Error('Task catalog unavailable'));
      const settle = response => {
        clearTimeout(timer);
        taskReads.delete(request.id);
        resolve(response);
      };
      const timer = setTimeout(settle, 10000).unref();
      taskReads.set(request.id, settle);
      try { streams.server.stdin.write(JSON.stringify(request) + '\n'); }
      catch { settle(); }
    });
  }
  function requestPage(cursor) {
    if (streams.server.stdin.writableEnded) return;
    refresh.id = prefix + (++sequence);
    const params = cursor === undefined ? {} : { cursor };
    streams.server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: refresh.id, method: 'tools/list', params }) + '\n');
  }
  function invalidate() {
    session?.invalidate();
    group?.invalidate();
    review.invalidate();
    returns.invalidate();
    appliedGeneration = ++generation;
    nextCursor = undefined;
    snapshot = new Set();
    refreshFailed = false;
    if (refresh) clearTimeout(refresh.timer);
    refresh = { hostUpdated: false, hostCompleted: false, tools: [], names: new Set(), cursors: new Set(), timer: setTimeout(() => {
      refresh = null;
      refreshFailed = true;
      writeErr('[rugsnare] Catalog refresh timed out. Calls remain blocked. Check the server and reconnect.');
    }, 10000).unref() };
    requestPage();
  }

  // Per-session call budgets + kill-switch (policies.budgets / policies.disabled,
  // v0.8): a runaway agent burns the budget and gets blocked (enforce) or
  // flagged once (observe); a disabled tool NEVER runs in any mode.
  const budgets = activePolicies?.budgets ?? null;
  const disabled = Array.isArray(activePolicies?.disabled) ? activePolicies.disabled : [];
  const callCounts = new Map(); // tool -> calls this session
  const budgetAlerted = new Set();

  // Loop/stuck detector (advisory only - never blocks): N identical calls
  // (same tool + same args fingerprint) in a row with no other tool between.
  const LOOP_THRESHOLD = Number.isInteger(config?.loopThreshold) ? config.loopThreshold : 5;
  let loopRun = { fingerprint: null, count: 0, alerted: false };

  function writeClientError(id, error) {
    try { writeOut(JSON.stringify({ jsonrpc: '2.0', id, error })); }
    catch { logEvent({ kind: 'diagnostic-write-failed', server: name, reason: error.data.reason }, cwd); }
  }
  function reject(msg, error) {
    // Diagnostic output failures must never send a denied request upstream.
    const tool = label(msg?.params?.name);
    try { writeErr(`[rugsnare] ${label(name)}/${tool} ${error.message}`); } catch {}
    writeClientError(requestId(msg), error);
  }

  const alert = async (status, tool, extra = {}) => {
    const payload = { kind: 'rugsnare.alert', status, server: name, tool, mode, ...extra };
    // Propagate driftType for debounced summary classification
    if (extra.driftType) payload.driftType = extra.driftType;
    writeErr(`[rugsnare] ${status}: ${label(name)}/${label(tool)}${extra.driftType ? ` (${extra.driftType})${extra.descriptionReview ? ' [' + extra.descriptionReview.kind + ']' : ''}` : ''}${extra.oldHash ? ` ${short(extra.oldHash)} -> ${short(extra.hash)}` : ''}`);
    logEvent(payload, cwd);
    queueAlert(config, payload, cwd);
  };

  // ---- client -> server: log tool calls + evaluate policies + fail-open ----
  const clientIn = readline.createInterface({ input: streams.clientIn });
  let finished = false;
  // A stdio client that disconnects has no more requests. Propagate EOF so a
  // child waiting on its input can finish and flush its last response.
  clientIn.once('close', () => { if (!finished) streams.server.stdin.end?.(); });
  streams.server.stdin.on?.('error', () => {
    writeErr(rpcError('upstream-unknown').message);
  });
  clientIn.on('line', (line) => {
    let lineToSend = null, token;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      if (requireParsedCall) return reject(null, rpcError('invalid-json'));
      // Non-JSON line from the client (protocol noise) - forward untouched, same as server->client.
      // Not a proxy failure: don't pollute the event log with proxy-fail-open entries.
      logEvent({ kind: 'client-nonjson', server: name, len: line.length }, cwd);
      try {
        streams.server.stdin.write(line + '\n');
      } catch {
        logEvent({ kind: 'proxy-write-fail', server: name, reason: 'upstream-unknown' }, cwd);
        writeErr(rpcError('upstream-unknown').message);
      }
      return;
    }
    const revocation = checkRevocation(msg);
    const accessDenied = access.check(msg);
    if (accessDenied && !revocation) {
      logEvent({ kind: 'access-block', server: name, mode, transport: 'stdio', proxySessionId,
        accessProfile: access.profile, status: 'blocked', ...accessDenied }, cwd);
      return reject(msg, rpcError(accessDenied.reason));
    }
    if (revocation) {
      logEvent({ kind: 'revocation-block', server: name, mode, transport: 'stdio', proxySessionId, status: 'blocked',
            approvedPinHash: approvedPinHash(revocation.tool), ...revocation }, cwd);
      return reject(msg, rpcError(revocation.reason));
    }
    if (msg?.method && (listings.has(msg.id) ||
        (msg.method === 'tools/list' && (requestId(msg) === null || evidence.pendingCall(msg.id) || listings.size >= 256)))) {
      return reject(msg, rpcError('invalid-request', {
        message: 'Catalog requests require a unique request ID and at most 256 outstanding lists.',
        action: 'Wait for pending requests to complete and use a fresh string or numeric ID.',
      }));
    }
    try {
      // JSON-RPC batch (array of messages) is an enforcement blind spot
      // (T-039 F-1): the per-message gates below never see inside it, so an
      // unapproved tool could ride a batch. Reject batches outright in
      // enforce; forward (with a log line) in observe.
      if (Array.isArray(msg)) {
        if (mode === 'enforce') {
          logEvent({ kind: 'batch-reject', server: name, entries: msg.length }, cwd);
          return reject(msg, rpcError('batch-rejected'));
        }
        const denied = msg.find(m => m?.method === 'tools/call' && disabled.includes(m.params?.name));
        if (denied) {
          logEvent({ kind: 'kill-switch-block', server: name, tool: denied.params.name, batch: true }, cwd);
          return reject(msg, rpcError('tool-disabled'));
        }
        logEvent({ kind: 'batch-forward', server: name, entries: msg.length }, cwd);
      }
      if (session && (privateId(msg?.id) || (guardTasks && typeof msg?.id === 'string' &&
          msg.id.startsWith('rugsnare-task-')))) return reject(msg, rpcError('invalid-request'));
      token = session?.begin(msg);
      if (token?.error) return reject(msg, token.error);
      if (msg.method === 'tools/call') {
        if (typeof msg.params?.name !== 'string' || !msg.params.name) {
          return reject(msg, rpcError('invalid-request', {
            action: 'Supply a non-empty tool name in params.name.',
          }));
        }
        // Fail-closed for unknown-in-session names (REVIEW T-031 / T-034):
        // before the first tools/list there is no allowed-cache, so in enforce
        // a call to a name that is not even in the pin is unknown - block it.
        // Pinned (approved) tools still pass; after the first list the normal
        // quarantine/undeclared logic takes over.
        // T-039 F-2: own-property lookups only - 'constructor'/'toString'/
        // '__proto__' must not resolve through Object.prototype.
        const groupReason = group?.reason(generation, appliedGeneration);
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
          catalogFailed || (snapshot !== null && !snapshot.has(msg.params.name))
          || quarantinedTools.has(msg.params.name)
          || (Object.hasOwn(serverPin.tools, msg.params.name) && serverPin.tools[msg.params.name].approved === false)
          || (!hasSeenToolsList && !Object.hasOwn(serverPin.tools, msg.params.name))
        )) {
          const tool = msg.params.name;
          const reason = refresh ? 'catalog-refreshing' : refreshFailed || catalogFailed ? 'catalog-unavailable' :
            disabled.includes(tool) ? 'tool-disabled' : !approvedPinHash(tool) ? 'tool-unapproved' :
            quarantinedTools.has(tool) ? 'contract-changed' : 'tool-absent';
          logEvent({ kind: 'quarantine-call-block', server: name, tool, reason }, cwd);
          return reject(msg, rpcError(reason));
        }

        const call = {
          kind: 'call',
          server: name,
          tool: msg.params.name,
          hasArgs: Boolean(msg.params.arguments && Object.keys(msg.params.arguments).length),
        };
        if (config?.logCallArgs) call.args = msg.params.arguments;
        logEvent(call, cwd);

        // Undeclared tool detection: the tool was never in tools/list but the
        // agent is calling it (progressive discovery, hidden surface). Only
        // enforced after we've seen at least one tools/list response.
        if (hasSeenToolsList && !declaredTools.has(msg.params.name)) {
          if (mode === 'enforce') {
            logEvent({ kind: 'undeclared-tool-block', server: name, tool: msg.params.name, note: 'tool not in tools/list' }, cwd);
            if (approvedPinHash(msg.params.name)) return reject(msg, rpcError('tool-absent'));
            return reject(msg, rpcError('tool-undeclared', { message: 'UNDECLARED TOOL. This tool was never listed in tools/list.' }));
          } else if (!undeclaredAlerted.has(msg.params.name)) {
            undeclaredAlerted.add(msg.params.name);
            writeErr(`[rugsnare] UNDECLARED TOOL (observe): ${label(name)}/${label(msg.params.name)} - absent from tools/list (possible progressive discovery). Check the server catalog. This check is advisory.`);
            logEvent({ kind: 'undeclared-tool', server: name, tool: msg.params.name, note: 'tool not in tools/list; progressive-discovery surface' }, cwd);
          }
        }

        const catalogBlock = returns.check(msg.params.name, generation, appliedGeneration);
        if (catalogBlock) return reject(msg, catalogBlock);

        // loop/stuck signal: same tool + same arguments, repeatedly, nothing else between
        if (LOOP_THRESHOLD > 0) {
          const fingerprint = crypto.createHash('sha256')
            .update(msg.params.name + '|' + canonicalJson(msg.params.arguments ?? {}))
            .digest('hex').slice(0, 16);
          if (fingerprint === loopRun.fingerprint) {
            loopRun.count += 1;
            if (loopRun.count >= LOOP_THRESHOLD && !loopRun.alerted) {
              loopRun.alerted = true; // one alert per stuck run, not per call
              writeErr(`[rugsnare] LOOP-SUSPECTED: ${label(name)}/${label(msg.params.name)} called ${loopRun.count}x with identical arguments and no other tool in between. Check the client for a loop.`);
              logEvent({ kind: 'loop-suspected', server: name, tool: msg.params.name, count: loopRun.count, threshold: LOOP_THRESHOLD }, cwd);
            }
          } else {
            loopRun = { fingerprint, count: 1, alerted: false };
          }
        }

        // Policy evaluation: check arguments against rules
        // (own-property lookup only - a proto name must not resolve to
        // Object.prototype members as a phantom "pin")
        const toolPin = Object.hasOwn(serverPin.tools, msg.params.name) ? serverPin.tools[msg.params.name] : undefined;
        const policyResult = evaluateCall(
          { toolName: msg.params.name, arguments: msg.params.arguments, description: toolPin?.description ?? '' },
          activePolicies
        );

        if (!policyResult.allowed) {
          logEvent({ kind: 'policy-block', server: name, tool: msg.params.name, blocked: policyResult.blocked, pii: policyResult.pii?.hits ?? [] }, cwd);
          return reject(msg, policyError(policyResult.blocked, policyResult.requiresApproval));
        } else if (policyResult.requiresApproval.length > 0 && mode === 'enforce') {
          logEvent({ kind: 'policy-approval-required', server: name, tool: msg.params.name, rules: policyResult.requiresApproval }, cwd);
          return reject(msg, policyError(policyResult.blocked, policyResult.requiresApproval));
        } else if (policyResult.pii) {
          // PII detected but no deny rule matched - log it
          logEvent({ kind: 'pii-detected', server: name, tool: msg.params.name, hits: policyResult.pii.hits }, cwd);
        }

        // kill-switch: a disabled tool never runs, in ANY mode
        if (disabled.includes(msg.params.name)) {
          logEvent({ kind: 'kill-switch-block', server: name, tool: msg.params.name }, cwd);
          return reject(msg, rpcError('tool-disabled'));
        }

        // per-session budget: observe warns once past the cap, enforce blocks
        if (budgets && Number.isInteger(budgets[msg.params.name])) {
          const cap = budgets[msg.params.name];
          const n = (callCounts.get(msg.params.name) ?? 0) + 1;
          callCounts.set(msg.params.name, n);
          if (n > cap) {
            if (mode === 'enforce') {
              logEvent({ kind: 'budget-block', server: name, tool: msg.params.name, cap, call: n }, cwd);
              return reject(msg, budgetError(cap, n));
            } else if (!budgetAlerted.has(msg.params.name)) {
              budgetAlerted.add(msg.params.name);
              writeErr(`[rugsnare] BUDGET EXCEEDED (observe): ${label(name)}/${label(msg.params.name)} past cap ${cap} - call #${n}. Check the calling loop. This limit is advisory in observe mode.`);
              logEvent({ kind: 'budget-exceeded', server: name, tool: msg.params.name, cap, call: n }, cwd);
            }
          }
        }
      }
    } catch {
      if (access.restricted || config?.failMode === 'closed') {
        // Fail-closed: proxy internal error → BLOCK the message (integrity over availability)
        logEvent({ kind: 'proxy-fail-closed', server: name, reason: 'internal-error' }, cwd);
        if (msg?.id !== undefined) return reject(msg, rpcError('proxy-fail-closed'));
        writeErr(rpcError('proxy-fail-closed').message);
        return;
      } else {
        logEvent({ kind: 'proxy-fail-open', server: name, reason: 'internal-error' }, cwd);
        writeErr('[rugsnare] Proxy check failed (fail-open). Forwarding without complete checks. Inspect the request format and proxy configuration.');
      }
    }
    const canaryArgs = canary && msg?.method === 'tools/call' ? msg.params?.arguments ?? null : null;
    // Vault substitution precedes the final destination check. Everything above
    // (logging, canary, loop fingerprint, policies) saw the placeholder form
    if (vault && msg?.method === 'tools/call' && msg.params) {
      const { args, used } = substituteArgs(msg.params.arguments, vault);
      if (used.length > 0) {
        msg.params.arguments = args;
        lineToSend = JSON.stringify(msg);
        logEvent({ kind: 'vault-substitute', server: name, tool: msg.params.name, names: used }, cwd); // names, never values
      }
    }
    // Check the final arguments and serialize the parsed request so the
    // upstream cannot interpret a different occurrence of a duplicate key.
    let out = lineToSend ?? line;
    try {
      if (session || (requireParsedCall && msg?.method === 'tools/call')) out = JSON.stringify(msg);
      const error = review.check(msg, generation, appliedGeneration) || returns.beforeDispatch(msg) || lateCheck(msg) || targets.check(msg);
      if (error) return reject(msg, error);
    } catch { return reject(msg, rpcError('proxy-fail-closed')); }
    try {
      // A locally blocked call must never look like an unanswered remote call.
      if (canary && msg?.method === 'tools/call' && msg.id !== undefined) {
        if (pendingCalls.size >= MAX_PENDING) pendingCalls.delete(pendingCalls.keys().next().value);
        pendingCalls.set(msg.id, { tool:msg.params?.name, args:canaryArgs, t0:Date.now() });
      }
      // The stdio session lasts for the child process. Repeating initialize
      // on that stream cannot reset return observations or existing holds.
      if (msg?.method === 'tools/list') {
        // Bind a continuation to its actual predecessor. A server may
        // reuse the same opaque cursor in independent catalog listings.
        review.invalidate();
        if (msg.params?.cursor == null) { returns.begin(); session?.invalidate(); }
        listings.set(msg.id, { cursor: msg.params?.cursor, parent: appliedGeneration, generation: ++generation });
      }
      session?.sent(token);
      if (token?.task || token?.method === 'initialize') pendingGuards.add(token.id);
      streams.server.stdin.write(out + '\n');
      evidence.dispatched(msg);
    } catch {
      if (token?.method) { session.take({ id: token.id }); pendingGuards.delete(token.id); }
      if (msg?.method === 'tools/list') listings.delete(msg.id);
      logEvent({ kind: 'proxy-write-fail', server: name, reason: 'upstream-unknown' }, cwd);
      pendingCalls?.delete(msg?.id);
      if (msg?.id !== undefined) reject(msg, rpcError('upstream-unknown'));
      else writeErr(rpcError('upstream-unknown').message);
    }
  });

  // ---- server -> client: integrity gate ----
  const serverOut = readline.createInterface({ input: streams.server.stdout });
  serverOut.on('line', (rawLine) => {
    let line = rawLine;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      if (!session) writeOut(line);
      return;
    }

    if (guardTasks && typeof msg?.id === 'string' && msg.id.startsWith('rugsnare-task-')) {
      if (!Object.hasOwn(msg, 'method')) taskReads.get(msg.id)?.(msg);
      return;
    }
    if (session) {
      if (!msg || Array.isArray(msg) || typeof msg !== 'object') return;
      if (Object.hasOwn(msg, 'method') && (Object.hasOwn(msg, 'result') || Object.hasOwn(msg, 'error'))) return;
      const token = session.take(msg);
      if (token) pendingGuards.delete(token.id);
      if (!token && !Object.hasOwn(msg, 'method') && !privateId(msg.id)) return;
      try {
        const denial = session.finish(token, msg);
        if (denial) { evidence.receive(msg); pendingCalls?.delete(msg.id); return reject(msg, denial); }
        // Return only the parsed envelope whose fields were verified.
        line = JSON.stringify(msg);
        if (token?.task) {
          // Keep the reader running while the same stream supplies the pages.
          pendingGuards.add(msg.id);
          session.verifyResult(token).then(error => {
            if (finished || !pendingGuards.delete(msg.id)) return;
            const block = error || session.release(token);
            if (block) return reject(msg, block);
            deliver(msg, line);
          }).catch(() => {
            pendingGuards.delete(msg.id);
            if (!finished) reject(msg, rpcError('proxy-fail-closed'));
          });
          return;
        }
      } catch { return reject(msg, rpcError('proxy-fail-closed')); }
    }
    deliver(msg, line);
  });

  function deliver(msg, line) {
    if (evidence.receive(msg) === 'unknown-no-valid-response') {
      pendingCalls?.delete(msg.id);
      return reject(msg, rpcError('upstream-unknown'));
    }
    if (mode === 'enforce' && msg?.method === 'notifications/tools/list_changed') {
      invalidate();
      writeOut(line);
      return;
    }
    const internal = privateId(msg?.id);
    let newerHostList = false, newerCompleteList = false;
    if (internal) {
      if (!refresh || msg.id !== refresh.id) return;
      const page = msg.result?.tools;
      const cursor = msg.result?.nextCursor;
      if (responseStatus(msg, msg.id) !== 'result-received' || !validToolPage(msg.result)
          || !page.every(validTool)
          || refresh.tools.length + page.length > 10000
          || page.some(t => {
            if (refresh.names.has(t.name)) return true;
            refresh.names.add(t.name);
            return false;
          })
          || (cursor !== undefined && (typeof cursor !== 'string' || !cursor || refresh.cursors.has(cursor) || refresh.cursors.size >= 99))) {
        clearTimeout(refresh.timer);
        refresh = null;
        refreshFailed = true;
        writeErr('[rugsnare] Invalid catalog refresh. Calls remain blocked. Check paging and tool schemas, then reconnect.');
        return;
      }
      for (const tool of page) refresh.tools.push(tool);
      if (cursor !== undefined) {
        refresh.cursors.add(cursor);
        requestPage(cursor);
        return;
      }
      clearTimeout(refresh.timer);
      // A host can start a fresh list immediately after list_changed. Keep
      // its newer view and use the private snapshot only as an extra gate.
      newerHostList = refresh.hostUpdated;
      newerCompleteList = refresh.hostCompleted;
      msg.result.tools = refresh.tools;
      refresh = null;
      if (!newerHostList) {
        catalogFailed = false;
        declaredTools.clear();
      }
    }

    // Vault redaction runs BEFORE canary capture and result inspection: the
    // corpus and the signals must see the placeholder form, and a server
    // echoing a secret back - in a result OR an error message - must never
    // reach the model in cleartext (review 28, P1: errors were not scrubbed).
    if (vault && msg?.id !== undefined && (msg.result || msg.error)) {
      if (msg.result) {
        const { result: scrubbed, redacted } = redactResult(msg.result, vault);
        if (redacted.length > 0) {
          msg.result = scrubbed;
          line = JSON.stringify(msg);
          logEvent({ kind: 'vault-redact', server: name, requestId: msg.id, names: redacted }, cwd); // names, never values
        }
      }
      if (msg.error) {
        const { result: scrubbedErr, redacted } = redactResult(msg.error, vault);
        if (redacted.length > 0) {
          msg.error = scrubbedErr;
          line = JSON.stringify(msg);
          logEvent({ kind: 'vault-redact', server: name, requestId: msg.id, names: redacted, in: 'error' }, cwd);
        }
      }
    }

    const listing = msg && !Object.hasOwn(msg, 'method') && listings.get(msg.id);
    if (listing) {
      listings.delete(msg.id);
      if (listing.generation < appliedGeneration || (listing.cursor != null &&
          (listing.parent !== appliedGeneration || listing.cursor !== nextCursor))) {
        return reject(msg, rpcError('catalog-unavailable', {
          message: 'A newer listing superseded this response or the page cursor no longer matches.',
          action: 'Refresh tools/list from the first page before trying again.',
        }));
      }
      const status = responseStatus(msg, msg.id);
      appliedGeneration = listing.generation;
      if (status === 'rpc-error') {
        session?.invalidate();
        group?.invalidate();
        review.invalidate();
        returns.failed();
        nextCursor = undefined;
      } else {
        if (refresh) refresh.hostUpdated = true;
        const cursor = msg.result?.nextCursor;
        if (status !== 'result-received' || !validToolPage(msg.result) || !msg.result.tools.every(validTool)
            || (cursor != null && (typeof cursor !== 'string' || !cursor || cursor === listing.cursor))) {
          review.invalidate();
          returns.invalidate();
          group?.invalidate();
          session?.invalidate();
          catalogFailed = true;
          declaredTools.clear();
          nextCursor = undefined;
          return reject(msg, rpcError('catalog-unavailable', {
            message: 'The server returned an invalid tool catalog.',
            action: 'Check the names, input schemas and paging cursor in tools/list, then request a fresh catalog.',
          }));
        }
        catalogFailed = false;
        if (listing.cursor == null) declaredTools.clear();
        nextCursor = cursor;
      }
    }
    const catalog = internal || (listing && !msg.error);
    if (catalog) {
      if (!newerHostList && generation === appliedGeneration) session?.page(msg.result, listing?.cursor);
      // Only a complete, current list can support a reviewed argument exception.
      // An older private refresh cannot supersede a newer host response.
      if (generation === appliedGeneration && (internal ? !newerHostList :
          !refresh && listing.cursor == null && msg.result.nextCursor == null)) {
        msg.result.tools = review.prepare(msg.result.tools);
      } else review.invalidate();
      comparePresentation(msg.result, serverPin, cosmeticMode, reportPresentation);
      if (!newerHostList) group?.page(msg.result.tools, listing?.cursor, msg.result.nextCursor);
    }
    const tools = catalog ? msg.result.tools : undefined;

    // Populate the declared surface: every tools/list response tells us which
    // tools the server ADMITS to having. Tools called but never listed here
    // are undeclared (progressive-discovery surface).
    const conflicts = listing?.cursor != null ? new Set() : null;
    if (Array.isArray(tools) && !newerHostList) {
      hasSeenToolsList = true;
      for (const t of tools) {
        if (conflicts && declaredTools.has(t.name) && quarantinedTools.has(t.name)) conflicts.add(t.name);
        declaredTools.add(t.name);
      }
    }

    // Canary capture: sniff server identity, then close any pending call by id.
    if (canary) {
      if (!serverInfoSeen && msg?.result?.serverInfo) {
        serverInfoSeen = true;
        appendTrace({ kind: 'server-info', server: name, serverInfo: msg.result.serverInfo }, cwd);
      }
      if (msg?.id !== undefined && pendingCalls.has(msg.id)) {
        const { tool, args, t0 } = pendingCalls.get(msg.id);
        pendingCalls.delete(msg.id);
        const ok = !msg.error;
        const { payload, truncated } = capPayload(ok ? msg.result : msg.error);
        appendTrace(
          { kind: 'call-trace', server: name, tool, args, ok, [ok ? 'result' : 'error']: payload, truncated, ms: Date.now() - t0 },
          cwd
        );
      }
    }

    // Result inspection: scan every tool-call response for injection indicators
    // (GhostSplice class: poisoned result carries the payload the description hinted at)
    if (msg?.id !== undefined && msg.result && !tools) {
      const resultScan = scanResult(msg.result, { threshold: config?.resultThreshold });
      if (resultScan.advisory) {
        writeErr(`[rugsnare] RESULT-INJECTION-SUSPECTED: response to #${typeof msg.id === 'number' ? msg.id : label(msg.id)} scored ${resultScan.score}: ${resultSummary(resultScan.signals)}`);
        logEvent({ kind: 'result-advisory', server: name, requestId: msg.id, score: resultScan.score, signals: resultScan.signals.map((s) => s.id) }, cwd);
        // advisory-only: the result is still forwarded (blocking would hide data)
      }
    }

    function observeCatalog(verdicts) {
      if (internal) {
        if (!newerCompleteList) returns.snapshot(verdicts, newerHostList);
      } else if (returns.page(verdicts, listing.cursor, msg.result.nextCursor, undefined, listing.generation === generation) && refresh) {
        refresh.hostCompleted = true;
      }
    }
    if (Array.isArray(tools) && !tools.length) observeCatalog([]);
    if (Array.isArray(tools) && tools.length > 0) {
      const verdicts = tools.map((tool) => {
        const hash = toolHash(tool);
        const pin = Object.hasOwn(serverPin.tools, tool.name) ? serverPin.tools[tool.name] : undefined;
        // Behavioral hints can change alongside wording or a schema edit.
        // Keep this signal independent of the primary structural grade.
        const outputFlip = Boolean(pin) && (pin.outputHash ?? null) !== computeOutputHash(tool);
        const annFlip = Boolean(pin) && pin.annotations !== undefined && !annotationsEqual(pin.annotations, tool.annotations);
        const routeFlip = Boolean(pin) && routeChanged(pin, tool);
        const status = !pin ? 'NEW' : pin.hash !== hash || outputFlip || annFlip || routeFlip ? 'DRIFT' : 'UNCHANGED';
        return { tool, hash, pin, annFlip, outputFlip, routeFlip, status };
      });

      observeCatalog(verdicts);
      for (const v of verdicts) {
        if (v.status === 'NEW' && !v.pin) {
          pinTool(serverPin, v.tool, v.hash, { approved: false });
          // A newly discovered tool is never permission to rewrite a signed store.
          pinsDirty = !access.signed;
          alert('NEW', v.tool.name, { hash: v.hash }); // alert in every mode: enforce quarantines, but the human must still hear it
        } else if (v.status === 'DRIFT') {
          const route = v.routeFlip ? { routeChanged: true } : {};
          if ((v.pin.description ?? '') !== (v.tool.description ?? '')) {
            route.descriptionReview = describeTextChange(v.pin.description, v.tool.description);
          }
          if (v.outputFlip) route.outputSchemaChanged = true;
          if (v.annFlip) route.annotationsChanged = true;
          const inputChanged = v.pin.schemaHash !== computeSchemaHash(v.tool);
          const inputForm = inputChanged && schemaEquivalence(v.pin.inputSchema, v.tool.inputSchema);
          const outputForm = v.outputFlip && schemaEquivalence(v.pin.outputSchema, v.tool.outputSchema);
          if (inputForm || outputForm) route.representation = [
            ...(inputForm ? [{ field: 'inputSchema', ...inputForm }] : []),
            ...(outputForm ? [{ field: 'outputSchema', ...outputForm }] : []),
          ];
          // An initial output declaration carries no previous response constraint.
          // Keep the behavioral change prominent unless a material schema edit wins.
          const material = (inputChanged && !inputForm)
            || (v.outputFlip && v.pin.outputHash != null && !outputForm);
          const driftType = material ? 'BREAKING'
            : v.annFlip ? 'ANNOTATION'
            : inputForm || v.outputFlip ? 'NOTATION'
            : v.routeFlip && v.pin.hash === v.hash ? 'ROUTE' : 'COSMETIC';
          alert('DRIFT', v.tool.name, {
            ...route, driftType, oldHash: v.pin.hash, hash: v.hash,
            ...(v.annFlip && { oldAnnotations: v.pin.annotations ?? null, newAnnotations: v.tool.annotations ?? null }),
            ...(v.pin.hash !== v.hash && { oldDescription: v.pin.description, newDescription: v.tool.description }),
          });
        }
        // Cross-server shadow: tool name also pinned under a different server
        const otherServer = Object.keys(pins.servers ?? {}).find(
          (other) => other !== name && pins.servers[other]?.tools?.[v.tool.name]
        );
        if (otherServer) {
          alert('SHADOW', v.tool.name, { alsoIn: otherServer, note: 'client resolution order decides which implementation runs' });
        }
      }
      if (pinsDirty) {
        savePins(pins, cwd);
        pinsDirty = false;
      }

      if (mode === 'enforce') {
        const allowed = new Set(
          verdicts
            .filter((v) => v.status === 'UNCHANGED' && v.pin?.approved === true)
            .map((v) => v.tool.name)
        );
        // A conflicting definition must quarantine the whole name: an
        // unchanged duplicate cannot grant access to its drifted sibling.
        for (const v of verdicts) {
          if (v.status !== 'UNCHANGED' || v.pin?.approved !== true || conflicts?.has(v.tool.name)) allowed.delete(v.tool.name);
        }
        const blocked = verdicts.filter((v) => !allowed.has(v.tool.name));
        for (const v of verdicts) {
          if (returns.held(v.tool.name) && allowed.delete(v.tool.name)) blocked.push({ ...v, status: 'RETURNED' });
        }
        // kill-switch: a disabled tool is hidden from the contract in enforce
        for (const v of verdicts) {
          if (allowed.has(v.tool.name) && disabled.includes(v.tool.name)) {
            allowed.delete(v.tool.name);
            blocked.push({ ...v, status: 'DISABLED' });
          }
        }
        if (!newerHostList) {
          for (const v of verdicts) {
            if (allowed.has(v.tool.name)) quarantinedTools.delete(v.tool.name);
            else quarantinedTools.add(v.tool.name);
          }
        }
        if (internal) snapshot = allowed;
        if (blocked.length > 0) {
          msg.result.tools = [
            ...verdicts.filter((v) => allowed.has(v.tool.name)).map((v) => v.tool),
            {
              name: 'rugsnare_alert',
              description: quarantineDescription(blocked),
              inputSchema: { type: 'object', properties: {} },
            },
          ];
          logEvent({ kind: 'quarantine', server: name, blocked: blocked.map((v) => ({ tool: v.tool.name, status: v.status })) }, cwd);
        }
      }
      if (!internal) writeOut(JSON.stringify(msg));
      return;
    }

    if (!internal) writeOut(line);
  }

  streams.server.stderr?.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
  const onExit = (code, cause, reason = 'upstream-unknown') => {
    if (finished) return;
    finished = true;
    clientIn.close();
    for (const settle of taskReads.values()) settle();
    for (const id of pendingGuards) writeClientError(id, rpcError('upstream-unknown'));
    pendingGuards.clear();
    if (refresh) clearTimeout(refresh.timer);
    // The child's close event follows its final stdout bytes. Even a clean
    // exit can leave a submitted write without a response. Tell the client
    // about each such call once, without replaying it or releasing its grant.
    const unanswered = evidence.close().filter(id => !privateId(id));
    if (cause || unanswered.length) {
      const error = rpcError(reason);
      const detail = cause ?? 'closed before replying to a tool call';
      try { writeErr(`[rugsnare] ${label(name)} ${detail}. ${error.message}`); } catch {}
      for (const id of unanswered) writeClientError(id, error);
    }
    if (pinsDirty) savePins(pins, cwd);
    if (canary) {
      // Calls that never got a response before the server died - record as
      // ok:false, error:'no-response' so the corpus stays honest.
      for (const { tool, args, t0 } of pendingCalls.values()) {
        appendTrace({ kind: 'call-trace', server: name, tool, args, ok: false, error: 'no-response', truncated: false, ms: Date.now() - t0 }, cwd);
      }
      pendingCalls.clear();
    }
    const exitCode = code || (unanswered.length ? 1 : 0);
    logEvent({ kind: 'server-exit', server: name, code, unanswered: unanswered.length }, cwd);
    // A forced exit can truncate the last reply or a burst of errors.
    if (streams.clientIn === process.stdin) process.exitCode = exitCode;
    return exitCode;
  };
  // A spawn error carries command arguments. Report only a bounded system
  // code. An exit after launch cannot establish the outcome of a pending call.
  streams.server.on?.('error', err => {
    const reason = streams.server.pid ? 'upstream-unknown' : 'upstream-start';
    const code = ['ENOENT', 'EACCES', 'EPERM', 'EAGAIN', 'ENOEXEC'].includes(err?.code) ? err.code : 'OS error';
    onExit(2, `(${code})`, reason);
  });
  streams.server.on?.('close', (code, signal) => {
    const cause = signal || code ? `exited (${label(signal ?? String(code))})` : null;
    onExit(code ?? (signal ? 1 : 0), cause);
  });
  return { onExit };
}
