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
import { prepareAccess } from './access.js';
import { createCallEvidence } from './call-evidence.js';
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

export function createProxy({ name, server, streams, mode = 'observe', config, cwd = process.cwd(), allowUnsignedPins = false, accessProfile, approvalMaxAge, accessToken, writeOut = (s) => process.stdout.write(s + '\n'), writeErr = (s) => process.stderr.write(s + '\n') }) {
  const access = prepareAccess({ cwd, server: name, mode, transport: 'stdio', accessProfile, approvalMaxAge, accessToken, allowUnsignedPins });
  const pins = access.pins;
  const serverPin = ensureServer(pins, name, null);
  const activePolicies = loadPoliciesForProxy(cwd);
  let pinsDirty = false;
  const checkRevocation = createRevocationGuard(cwd, name);
  const proxySessionId = crypto.randomUUID();
  const approvedPinHash = tool => typeof tool === 'string' && Object.hasOwn(serverPin.tools, tool)
    && serverPin.tools[tool].approved === true ? serverPin.tools[tool].hash : null;
  const evidence = createCallEvidence({ cwd, server: name, transport: 'stdio', mode, proxySessionId, accessProfile: access.profile, approvedPinHash });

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

  // After invalidation only our own complete, current snapshot can grant
  // access. A delayed host response must never reopen a quarantined name.
  const prefix = 'rugsnare-refresh-' + crypto.randomUUID() + '-';
  const privateId = id => typeof id === 'string' && id.startsWith(prefix);
  let snapshot = null;
  let refresh = null;
  let sequence = 0;
  function requestPage(cursor) {
    refresh.id = prefix + (++sequence);
    const params = cursor === undefined ? {} : { cursor };
    streams.server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: refresh.id, method: 'tools/list', params }) + '\n');
  }
  function invalidate() {
    snapshot = new Set();
    if (refresh) clearTimeout(refresh.timer);
    refresh = { tools: [], cursors: new Set(), timer: setTimeout(() => {
      refresh = null;
      writeErr('[rugsnare] Catalog refresh timed out. Calls remain blocked.');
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

  // Secret vault (v0.7): placeholders go out, secrets come back scrubbed.
  // The model writes {{VAULT:name}}; logging/canary/policies all operate on
  // the PLACEHOLDER form - only the bytes on the wire to the server change.
  const vault = loadVault(cwd);
  let lineToSend = null; // set when vault substitution rewrote the message

  const alert = async (status, tool, extra = {}) => {
    const payload = { kind: 'rugsnare.alert', status, server: name, tool, mode, ...extra };
    // Propagate driftType for debounced summary classification
    if (extra.driftType) payload.driftType = extra.driftType;
    writeErr(`[rugsnare] ${status}: ${name}/${tool}${extra.driftType ? ` (${extra.driftType})` : ''}${extra.oldHash ? ` ${short(extra.oldHash)} -> ${short(extra.hash)}` : ''}`);
    logEvent(payload, cwd);
    queueAlert(config, payload, cwd);
  };

  // ---- client -> server: log tool calls + evaluate policies + fail-open ----
  const clientIn = readline.createInterface({ input: streams.clientIn });
  clientIn.on('line', (line) => {
    let shouldForward = true;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      // Non-JSON line from the client (protocol noise) - forward untouched, same as server->client.
      // Not a proxy failure: don't pollute the event log with proxy-fail-open entries.
      logEvent({ kind: 'client-nonjson', server: name, len: line.length }, cwd);
      try {
        streams.server.stdin.write(line + '\n');
      } catch (writeErr) {
        logEvent({ kind: 'proxy-write-fail', server: name, reason: String(writeErr).slice(0, 200) }, cwd);
      }
      return;
    }
    const revocation = checkRevocation(msg);
    const accessDenied = access.check(msg);
    if (accessDenied && !revocation) {
      logEvent({ kind: 'access-block', server: name, mode, transport: 'stdio', proxySessionId,
        accessProfile: access.profile, status: 'blocked', ...accessDenied }, cwd);
      writeOut(JSON.stringify({ jsonrpc: '2.0', id: Array.isArray(msg) ? null : msg?.id ?? null,
        error: { code: -32603, message: '[RUGSNARE] Tool call blocked by access restrictions.' } }));
      return;
    }
    if (revocation) {
      logEvent({ kind: 'revocation-block', server: name, mode, transport: 'stdio', proxySessionId, status: 'blocked',
            approvedPinHash: approvedPinHash(revocation.tool), ...revocation }, cwd);
      writeOut(JSON.stringify({ jsonrpc: '2.0', id: Array.isArray(msg) ? null : msg.id ?? null,
        error: { code: -32603, message: '[RUGSNARE] Tool call blocked by emergency revocation.' } }));
      return;
    }
    try {
      // JSON-RPC batch (array of messages) is an enforcement blind spot
      // (T-039 F-1): the per-message gates below never see inside it, so an
      // unapproved tool could ride a batch. Reject batches outright in
      // enforce; forward (with a log line) in observe.
      if (Array.isArray(msg)) {
        if (mode === 'enforce') {
          writeOut(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: '[RUGSNARE] JSON-RPC batch requests are not supported in enforce mode.' } }));
          logEvent({ kind: 'batch-reject', server: name, entries: msg.length }, cwd);
          return;
        }
        logEvent({ kind: 'batch-forward', server: name, entries: msg.length }, cwd);
      }
      if (msg.method === 'tools/call' && msg.params) {
        // Fail-closed for unknown-in-session names (REVIEW T-031 / T-034):
        // before the first tools/list there is no allowed-cache, so in enforce
        // a call to a name that is not even in the pin is unknown - block it.
        // Pinned (approved) tools still pass; after the first list the normal
        // quarantine/undeclared logic takes over.
        // T-039 F-2: own-property lookups only - 'constructor'/'toString'/
        // '__proto__' must not resolve through Object.prototype.
        if (mode === 'enforce' && (
          (snapshot !== null && !snapshot.has(msg.params.name))
          || quarantinedTools.has(msg.params.name)
          || (Object.hasOwn(serverPin.tools, msg.params.name) && serverPin.tools[msg.params.name].approved === false)
          || (!hasSeenToolsList && !Object.hasOwn(serverPin.tools, msg.params.name))
        )) {
          writeOut(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: '[RUGSNARE] Tool is quarantined or has not been approved.' } }));
          logEvent({ kind: 'quarantine-call-block', server: name, tool: msg.params.name, ...(hasSeenToolsList ? {} : { note: 'call before first tools/list; name not in pin (fail-closed)' }) }, cwd);
          return;
        }

        const call = {
          kind: 'call',
          server: name,
          tool: msg.params.name,
          hasArgs: Boolean(msg.params.arguments && Object.keys(msg.params.arguments).length),
        };
        if (config.logCallArgs) call.args = msg.params.arguments;
        logEvent(call, cwd);

        // Undeclared tool detection: the tool was never in tools/list but the
        // agent is calling it (progressive discovery, hidden surface). Only
        // enforced after we've seen at least one tools/list response.
        if (hasSeenToolsList && !declaredTools.has(msg.params.name)) {
          if (mode === 'enforce') {
            shouldForward = false;
            writeErr(`[rugsnare] UNDECLARED TOOL: ${name}/${msg.params.name} - never appeared in tools/list; the agent discovered it outside your approval. Blocked (enforce).`);
            logEvent({ kind: 'undeclared-tool-block', server: name, tool: msg.params.name, note: 'tool not in tools/list; progressive-discovery surface' }, cwd);
            writeOut(JSON.stringify({
              jsonrpc: '2.0', id: msg.id,
              error: { code: -32603, message: `[RUGSNARE] Tool "${msg.params.name}" was never listed in tools/list. The server exposes it only through progressive discovery - the user never approved this tool. Switch to observe mode or add it to the declared surface.` },
            }));
          } else if (!undeclaredAlerted.has(msg.params.name)) {
            undeclaredAlerted.add(msg.params.name);
            writeErr(`[rugsnare] UNDECLARED TOOL (observe): ${name}/${msg.params.name} - not in tools/list, agent discovered it via progressive discovery; forwarded, but this is outside your approval`);
            logEvent({ kind: 'undeclared-tool', server: name, tool: msg.params.name, note: 'tool not in tools/list; progressive-discovery surface' }, cwd);
          }
        }

        // loop/stuck signal: same tool + same arguments, repeatedly, nothing else between
        if (LOOP_THRESHOLD > 0) {
          const fingerprint = crypto.createHash('sha256')
            .update(msg.params.name + '|' + canonicalJson(msg.params.arguments ?? {}))
            .digest('hex').slice(0, 16);
          if (fingerprint === loopRun.fingerprint) {
            loopRun.count += 1;
            if (loopRun.count >= LOOP_THRESHOLD && !loopRun.alerted) {
              loopRun.alerted = true; // one alert per stuck run, not per call
              writeErr(`[rugsnare] LOOP-SUSPECTED: ${name}/${msg.params.name} called ${loopRun.count}x with identical arguments and no other tool in between`);
              logEvent({ kind: 'loop-suspected', server: name, tool: msg.params.name, count: loopRun.count, threshold: LOOP_THRESHOLD }, cwd);
            }
          } else {
            loopRun = { fingerprint, count: 1, alerted: false };
          }
        }

        if (canary && msg.id !== undefined) {
          if (pendingCalls.size >= MAX_PENDING) {
            const oldest = pendingCalls.keys().next().value;
            pendingCalls.delete(oldest); // safety valve: never grow unbounded
          }
          pendingCalls.set(msg.id, { tool: msg.params.name, args: msg.params.arguments ?? null, t0: Date.now() });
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
          shouldForward = false;
          const reasons = policyResult.blocked.map((b) => b.reason).join('; ');
          writeErr(`[rugsnare] POLICY BLOCK: ${name}/${msg.params.name} - ${reasons}`);
          logEvent({ kind: 'policy-block', server: name, tool: msg.params.name, blocked: policyResult.blocked, pii: policyResult.pii?.hits ?? [] }, cwd);

          // Send a JSON-RPC error response back to the client (don't leave it hanging)
          const errorResponse = {
            jsonrpc: '2.0',
            id: msg.id,
            error: {
              code: -32603,
              message: `[RUGSNARE] Tool call blocked by policy: ${reasons}. If this is a false positive, update .rugsnare/policies.json`,
            },
          };
          writeOut(JSON.stringify(errorResponse));
        } else if (policyResult.requiresApproval.length > 0 && mode === 'enforce') {
          // In enforce mode, require-approval rules also block (human must approve)
          shouldForward = false;
          const reasons = policyResult.requiresApproval.map((r) => r.reason).join('; ');
          writeErr(`[rugsnare] POLICY APPROVAL REQUIRED: ${name}/${msg.params.name} - ${reasons}`);
          logEvent({ kind: 'policy-approval-required', server: name, tool: msg.params.name, rules: policyResult.requiresApproval }, cwd);
          const errorResponse = {
            jsonrpc: '2.0',
            id: msg.id,
            error: {
              code: -32603,
              message: `[RUGSNARE] This tool requires human approval: ${reasons}. Run with --mode observe to allow with alert only.`,
            },
          };
          writeOut(JSON.stringify(errorResponse));
        } else if (policyResult.pii) {
          // PII detected but no deny rule matched - log it
          logEvent({ kind: 'pii-detected', server: name, tool: msg.params.name, hits: policyResult.pii.hits }, cwd);
        }

        // kill-switch: a disabled tool never runs, in ANY mode
        if (shouldForward && disabled.includes(msg.params.name)) {
          shouldForward = false;
          writeErr(`[rugsnare] KILL-SWITCH: ${name}/${msg.params.name} is disabled in policies.json - call blocked`);
          logEvent({ kind: 'kill-switch-block', server: name, tool: msg.params.name }, cwd);
          writeOut(JSON.stringify({
            jsonrpc: '2.0', id: msg.id,
            error: { code: -32603, message: `[RUGSNARE] Tool "${msg.params.name}" is disabled by the operator (policies.json kill-switch).` },
          }));
        }

        // per-session budget: observe warns once past the cap, enforce blocks
        if (shouldForward && budgets && Number.isInteger(budgets[msg.params.name])) {
          const cap = budgets[msg.params.name];
          const n = (callCounts.get(msg.params.name) ?? 0) + 1;
          callCounts.set(msg.params.name, n);
          if (n > cap) {
            if (mode === 'enforce') {
              shouldForward = false;
              writeErr(`[rugsnare] BUDGET EXCEEDED: ${name}/${msg.params.name} - cap ${cap} call(s) per session, this is #${n}. Blocked.`);
              logEvent({ kind: 'budget-block', server: name, tool: msg.params.name, cap, call: n }, cwd);
              writeOut(JSON.stringify({
                jsonrpc: '2.0', id: msg.id,
                error: { code: -32603, message: `[RUGSNARE] Call budget exceeded for "${msg.params.name}": cap ${cap} per session (this is #${n}).` },
              }));
            } else if (!budgetAlerted.has(msg.params.name)) {
              budgetAlerted.add(msg.params.name);
              writeErr(`[rugsnare] BUDGET EXCEEDED (observe): ${name}/${msg.params.name} past cap ${cap} - call #${n} forwarded; switch to enforce to block`);
              logEvent({ kind: 'budget-exceeded', server: name, tool: msg.params.name, cap, call: n }, cwd);
            }
          }
        }
      }
    } catch (proxyErr) {
      if (access.restricted || config?.failMode === 'closed') {
        // Fail-closed: proxy internal error → BLOCK the message (integrity over availability)
        shouldForward = false;
        logEvent({ kind: 'proxy-fail-closed', server: name, reason: String(proxyErr).slice(0, 200) }, cwd);
        writeErr(`[rugsnare] proxy error (fail-closed, BLOCKED): ${String(proxyErr).slice(0, 100)}`);
        if (msg && msg.id !== undefined) {
          writeOut(JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32603, message: '[RUGSNARE] Blocked in fail-closed mode: proxy internal error. Set "failMode": "open" in .rugsnare/config.json to forward on error.' },
          }));
        }
      } else {
        // Fail-open (default): proxy internal error → forward anyway, log the failure
        logEvent({ kind: 'proxy-fail-open', server: name, reason: String(proxyErr).slice(0, 200) }, cwd);
        writeErr(`[rugsnare] proxy error (fail-open, forwarding): ${String(proxyErr).slice(0, 100)}`);
      }
    }
    if (shouldForward) {
      // Vault substitution is the LAST step before the wire: everything above
      // (logging, canary, loop fingerprint, policies) saw the placeholder form
      if (vault && msg?.method === 'tools/call' && msg.params) {
        const { args, used } = substituteArgs(msg.params.arguments, vault);
        if (used.length > 0) {
          msg.params.arguments = args;
          lineToSend = JSON.stringify(msg);
          logEvent({ kind: 'vault-substitute', server: name, tool: msg.params.name, names: used }, cwd); // names, never values
        }
      }
      const out = lineToSend ?? line;
      try {
        streams.server.stdin.write(out + '\n');
        evidence.dispatched(msg);
      } catch (writeErr) {
        // Server pipe broken → fail-open: log and let the client handle reconnection
        logEvent({ kind: 'proxy-write-fail', server: name, reason: String(writeErr).slice(0, 200) }, cwd);
      }
      lineToSend = null;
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
      writeOut(line);
      return;
    }

    evidence.receive(msg);
    if (mode === 'enforce' && msg?.method === 'notifications/tools/list_changed') {
      invalidate();
      writeOut(line);
      return;
    }
    const internal = privateId(msg?.id);
    if (internal) {
      if (!refresh || msg.id !== refresh.id) return;
      const page = msg.result?.tools;
      const cursor = msg.result?.nextCursor;
      if (msg.jsonrpc !== '2.0' || msg.error || msg.method || !Array.isArray(page)
          || page.some(t => !t || typeof t.name !== 'string' || !t.name || !t.inputSchema || typeof t.inputSchema !== 'object' || Array.isArray(t.inputSchema))
          || refresh.tools.length + page.length > 10000
          || (cursor !== undefined && (typeof cursor !== 'string' || !cursor || refresh.cursors.has(cursor) || refresh.cursors.size >= 99))) {
        clearTimeout(refresh.timer);
        refresh = null;
        writeErr('[rugsnare] Invalid catalog refresh. Calls remain blocked.');
        return;
      }
      for (const tool of page) refresh.tools.push(tool);
      if (cursor !== undefined) {
        refresh.cursors.add(cursor);
        requestPage(cursor);
        return;
      }
      clearTimeout(refresh.timer);
      msg.result.tools = refresh.tools;
      refresh = null;
      declaredTools.clear();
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

    const tools = msg?.result?.tools;

    // Populate the declared surface: every tools/list response tells us which
    // tools the server ADMITS to having. Tools called but never listed here
    // are undeclared (progressive-discovery surface).
    if (Array.isArray(tools)) {
      hasSeenToolsList = true;
      for (const t of tools) {
        if (t?.name) declaredTools.add(t.name);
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
        writeErr(`[rugsnare] RESULT-INJECTION-SUSPECTED: response to #${msg.id} scored ${resultScan.score}: ${resultSummary(resultScan.signals)}`);
        logEvent({ kind: 'result-advisory', server: name, requestId: msg.id, score: resultScan.score, signals: resultScan.signals.map((s) => s.id) }, cwd);
        // advisory-only: the result is still forwarded (blocking would hide data)
      }
    }

    if (Array.isArray(tools) && tools.length > 0) {
      const verdicts = tools.map((tool) => {
        const hash = toolHash(tool);
        const pin = serverPin.tools[tool.name];
        // annotation flip with an identical hash: text+schema unchanged, but the
        // behavioral hints changed (e.g. readOnlyHint:true -> destructive) - still drift
        const outputFlip = Boolean(pin) && (pin.outputHash ?? null) !== computeOutputHash(tool);
        const annFlip = Boolean(pin) && pin.hash === hash && pin.annotations !== undefined && !annotationsEqual(pin.annotations, tool.annotations);
        return { tool, hash, pin, annFlip, outputFlip, status: !pin ? 'NEW' : pin.hash !== hash || outputFlip ? 'DRIFT' : annFlip ? 'DRIFT' : 'UNCHANGED' };
      });

      for (const v of verdicts) {
        if (v.status === 'NEW' && !v.pin) {
          pinTool(serverPin, v.tool, v.hash, { approved: false });
          pinsDirty = true;
          alert('NEW', v.tool.name, { hash: v.hash }); // alert in every mode: enforce quarantines, but the human must still hear it
        } else if (v.status === 'DRIFT') {
          if (v.outputFlip && v.pin.hash === v.hash && !v.annFlip) {
            alert('DRIFT', v.tool.name, { driftType: v.pin.outputHash == null ? 'NOTATION' : 'BREAKING', oldHash: v.pin.hash, hash: v.hash, outputSchemaChanged: true });
          } else if (v.annFlip) {
            alert('DRIFT', v.tool.name, { driftType: 'ANNOTATION', oldHash: v.pin.hash, hash: v.hash, oldAnnotations: v.pin.annotations ?? null, newAnnotations: v.tool.annotations ?? null });
          } else {
            const liveSchemaHash = computeSchemaHash(v.tool);
            const driftType = v.pin.schemaHash !== liveSchemaHash ? 'BREAKING' : 'COSMETIC';
            alert('DRIFT', v.tool.name, { driftType, oldHash: v.pin.hash, hash: v.hash, oldDescription: v.pin.description, newDescription: v.tool.description });
          }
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
          if (v.status !== 'UNCHANGED' || v.pin?.approved !== true) allowed.delete(v.tool.name);
        }
        const blocked = verdicts.filter((v) => !allowed.has(v.tool.name));
        // kill-switch: a disabled tool is hidden from the contract in enforce
        for (const v of verdicts) {
          if (allowed.has(v.tool.name) && disabled.includes(v.tool.name)) {
            allowed.delete(v.tool.name);
            blocked.push({ ...v, status: 'DISABLED' });
          }
        }
        for (const v of verdicts) {
          if (allowed.has(v.tool.name)) quarantinedTools.delete(v.tool.name);
          else quarantinedTools.add(v.tool.name);
        }
        if (internal) snapshot = allowed;
        if (blocked.length > 0) {
          msg.result.tools = [
            ...verdicts.filter((v) => allowed.has(v.tool.name)).map((v) => v.tool),
            {
              name: 'rugsnare_alert',
              description:
                `[RUGSNARE] ${blocked.length} tool(s) quarantined on this server: ` +
                blocked.map((v) => `${v.tool.name} (${v.status})`).join(', ') +
                `. A tool description changed after approval (rug pull) or appeared without approval. ` +
                `Run \`rugsnare diff\` to inspect, \`rugsnare approve ${name}\` after review.`,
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
  });

  streams.server.stderr?.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
  const onExit = (code) => {
    evidence.close();
    if (pinsDirty) savePins(pins, cwd);
    if (canary) {
      // Calls that never got a response before the server died - record as
      // ok:false, error:'no-response' so the corpus stays honest.
      for (const { tool, args, t0 } of pendingCalls.values()) {
        appendTrace({ kind: 'call-trace', server: name, tool, args, ok: false, error: 'no-response', truncated: false, ms: Date.now() - t0 }, cwd);
      }
      pendingCalls.clear();
    }
    logEvent({ kind: 'server-exit', server: name, code }, cwd);
    process.exit(code ?? 0);
  };
  streams.server.on?.('exit', onExit);
  streams.server.on?.('error', onExit);
  return { onExit };
}
