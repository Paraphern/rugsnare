import fs from 'node:fs';
import path from 'node:path';
import { prepareAccess } from './access.js';
import { prepareArgumentReview } from './argument-review.js';
import { openReturnStore } from './return-store.js';
import { canonicalJson } from './hash.js';
import { loadConfig } from './alerts.js';
import { policyVersionFor } from './pins.js';
import { assertSeparateToken } from './proxy-http.js';
import { createRevocationGuard } from './revocations.js';
import { inspectTarget, listTargets, targetReasons } from './targets.js';
import { originalOf } from './wrap.js';

// Reuse the runtime access check. Never invoke a live target check, which
// would create usage records and audit events for a call that never happened.
const call = name => ({ method: 'tools/call', params: { name } });
const count = (map, code) => map.set(code, (map.get(code) ?? 0) + 1);

// Check local state before spawning a child or listening. Reuse this in
// doctor without starting discovery, issuing a review or spending a use.
export function preflightReviews({ cwd, server, mode, transport, endpoint, pins, accessProfile,
  returnScope, argumentMode, allowUnsignedPins }) {
  if (argumentMode === 'verified-read') {
    try {
      prepareArgumentReview({ cwd, server, mode, transport, endpoint, pins, accessProfile,
        argumentMode, allowUnsignedPins });
    } catch {
      throw new Error('Cannot verify argument reviews. Check the signed pins, endpoint and profile. See rugsnare arguments --help.');
    }
  }
  if (returnScope !== undefined) {
    try {
      const store = openReturnStore({ cwd, server, scope: returnScope, accessProfile, endpoint,
        serverPin: Object.hasOwn(pins.servers, server) ? pins.servers[server] : undefined });
      return store.initial.filter(row => row.held).length;
    } catch {
      throw new Error('Cannot verify persistent return state. Check signed pins, endpoint, scope, profile and checkpoint. See rugsnare returns --help.');
    }
  }
  return 0;
}

function describeSettings(launch, config, title, print) {
  const mode = launch.mode ?? config.mode;
  const target = launch.targetMode ?? 'off';
  const text = launch.cosmeticMode ?? 'strict';
  if (!['observe','enforce'].includes(mode) || !['off','observe','enforce'].includes(target)
    || !['strict','reviewed-text'].includes(text)) return false;
  const profile = launch.accessProfile !== undefined;
  const ttl = launch.approvalMaxAge;
  if (launch.quarantineScope === 'catalog') print('  catalog quarantine enabled, complete discovery required');
  if (launch.guardTasks) print('  delayed result contract checks enabled');
  if (launch.guardInstructions) print('  server instruction checks enabled');
  const closed = launch.guardTasks || launch.guardInstructions || launch.quarantineScope === 'catalog' || launch.url || launch.failClosed || config.failMode === 'closed' ||
    launch.holdOnReturn || launch.returnScope !== undefined || launch.argumentMode === 'verified-read' ||
    profile || ttl !== undefined || target === 'enforce' || text === 'reviewed-text';
  if (launch.returnScope !== undefined) print('  persistent return holds enabled across restarts');
  else if (launch.holdOnReturn) print('  returning tools held until proxy restart');
  if (launch.argumentMode && launch.argumentMode !== 'off') print('  argument mode ' + launch.argumentMode);
  if (launch.reviewOutput) print('  output review enabled (advisory)');
  const age = ttl === undefined ? 'off' : Number.isSafeInteger(ttl) ? ttl + 's' : 'invalid';
  print(`  ${title} | contract ${mode} | target ${target} | description ${text} | internal errors fail-${closed ? 'closed' : 'open'}`);
  print(`  access profile ${profile ? 'selected' : 'off'} | approval age limit ${age}`);
  return true;
}

function checkWrappers(configs, config, parseRuntimeArgs, print, warn) {
  let total = 0, http = 0, invalid = 0;
  for (const {servers} of configs) {
    for (const [server, entry] of Object.entries(servers ?? {})) {
      const original = originalOf(entry);
      if (!original) continue;
      if (original.url) { http++; continue; }
      total++;
      try {
        if (entry.command !== 'npx' || !Array.isArray(entry.args) || !['-y', '--yes'].includes(entry.args[0])
          || !/^rugsnare(?:@[^\s]+)?$/.test(entry.args[1]) || entry.args[2] !== 'run') throw new Error();
        const options = parseRuntimeArgs(entry.args.slice(3));
        if (options.name !== server || options.url || options._[0] !== original.command ||
          canonicalJson(options._.slice(1)) !== canonicalJson(original.args ?? [])) throw new Error();
        if (total <= 10 && !describeSettings(options, config, 'stdio wrapper ' + total, print)) throw new Error();
      } catch { invalid++; }
    }
  }
  if (total > 10) print(`  ${total - 10} additional stdio wrapper(s) omitted.`);
  if (invalid) warn(`${invalid} wrapper(s) need review. Compare the saved original command and arguments. Put proxy flags before --. Check with doctor --runtime.`);
  if (http) warn(`${http} HTTP wrapper(s) point to a local proxy. Check the separate proxy launch with doctor --runtime.`);
}

// Compare only credentials the operator supplied for this launch. Do not fetch
// external credentials, print header names or resolve arbitrary providers.
function checkHttpAuth(url, entry, token, problems) {
  const auth = entry?.auth;
  const values = [...Object.entries(entry?.headers ?? {}).flat(), auth?.header, auth?.token, auth?.value];
  const resolved = v => String(v ?? '').replace(/\$\{(\w+)\}/g, (_, key) => process.env[key] ?? '');
  try { assertSeparateToken(url, token, values.map(resolved)); }
  catch {
    problems.push('The local profile token is also in the upstream URL or credentials. Use separate tokens before starting the HTTP proxy.');
  }
}

function inspectAccess(cwd, launch, config, auth, warn, problems) {
  const mode = launch.mode ?? config.mode;
  const server = launch.name;
  const transport = launch.url ? 'http' : 'stdio';
  const token = launch.accessTokenEnv === undefined ? undefined : process.env[launch.accessTokenEnv];
  if (launch.accessTokenEnv !== undefined && token === undefined) {
    problems.push('Local access token environment variable is missing. Set the variable selected by --access-token-env.');
    return;
  }
  let access;
  try {
    access = prepareAccess({ ...launch, cwd, mode, server, transport, accessToken: token,
      endpoint: launch.url ? {url: launch.url} : {command: launch._[0], args: launch._.slice(1)} });
  } catch (error) {
    // No raw filesystem or JSON errors. They may include paths or file contents.
    const msg = error.message ?? '';
    if (msg.includes('current verifier policy')) {
      if (!problems.some(p => p.startsWith('[POLICY]'))) problems.push('[POLICY] Run rugsnare migrate check before using access restrictions.');
      return;
    }
    if (msg.startsWith('HTTP access profile requires')) problems.push('Set --access-token-env to a separate local bearer token variable containing 64 lowercase hex characters.');
    else if (msg.startsWith('Guards require the original signed endpoint'))
      problems.push('Check --name and match the original signed endpoint exactly, including the URL or the command and its arguments.');
    else if (msg.startsWith('Guard requires a reviewed instructions pin'))
      problems.push('Missing or invalid server instructions pin. Review the current instructions with rugsnare change inspect before enabling --guard-instructions.');
    else if (launch.returnScope !== undefined && launch.argumentMode === 'verified-read') problems.push('Use --argument-mode shadow or off with --return-scope.');
    else if (msg.startsWith('Access token')) problems.push('Use --access-token-env only with an HTTP --access-profile.');
    else if (msg.startsWith('Approval max age')) problems.push('Set --approval-max-age to an integer from 1 to 31536000 seconds.');
    else if (/^(Cannot read |Invalid JSON in |Access profile|Invalid access profile)/.test(msg)) {
      problems.push('Check --access-profile and .rugsnare/access-profiles.json. Verify file permissions, JSON and the selected server and tools.');
    } else problems.push('This launch failed access validation. Check --mode enforce, signed tool pins and any unsigned override. See rugsnare run --help.');
    return;
  }
  if (launch.url && token) checkHttpAuth(launch.url, auth, token, problems);
  const sp = Object.hasOwn(access.pins?.servers ?? {}, server) ? access.pins.servers[server] : null;
  const tools = Object.keys(sp?.tools ?? {});
  if (!tools.length) warn('No tool pins for this server. Check --name and review the catalog before enforcing.');
  const denied = new Map();
  for (const name of tools) {
    const rejection = access.check(call(name));
    if (rejection) count(denied, rejection.reason);
  }
  for (const [code, n] of denied) warn(`[${code}] Access would block ${n} pinned tool(s). Run rugsnare explain ${code}.`);
  const endpoint = launch.url ? {url: launch.url} : {command: launch._[0], args: launch._.slice(1)};
  try {
    const held = preflightReviews({ ...launch, cwd, server, mode, transport, endpoint, pins: access.pins });
    if (held) warn(`[tool-returned] Persistent holds affect ${held} tool(s). See rugsnare returns --help.`);
  } catch (error) { problems.push(error.message); }
  if (sp?.cmd && canonicalJson(endpoint) !== canonicalJson(sp.cmd)) {
    const message = '[target-endpoint] ' + targetReasons['target-endpoint'].join(' ');
    if (launch.targetMode === 'enforce') problems.push(message);
    else warn(message);
  }
}

export function runtimeDoctor({cwd = process.cwd(), pins, configs = [], flags = {},
  parseRuntimeArgs, warn, problems, print = console.log}) {
  const launch = flags.runtime;
  const file = name => path.join(cwd, '.rugsnare', name);
  print('\nRuntime checks use local files and the supplied options. No live proxy was queried.');
  let config;
  try { config = loadConfig(cwd, { strict: true }); }
  catch {
    problems.push('Cannot read .rugsnare/config.json as a JSON object. Restore the configuration before starting the proxy.');
    return;
  }
  if (!['open', 'closed'].includes(config.failMode)) problems.push('Set failMode in .rugsnare/config.json to open or closed.');
  const title = !launch ? 'stdio defaults' : launch.url ? 'HTTP launch' : 'stdio launch';
  if (!describeSettings(launch ?? {}, config, title, print)) {
    problems.push('Invalid proxy mode. Check .rugsnare/config.json and run rugsnare explain modes.');
    return;
  }
  const active = ['enforce', 'observe'].includes(launch?.targetMode);
  if (pins && (Object.keys(pins.servers ?? {}).length || pins.policyVersion) && pins.policyVersion !== policyVersionFor()) {
    const message = '[POLICY] The verifier version changed. Run rugsnare migrate check and review with the previous version before migrating.';
    if (launch?.guardTasks || launch?.guardInstructions || launch?.quarantineScope === 'catalog' ||
        active || launch?.accessProfile !== undefined || launch?.approvalMaxAge !== undefined ||
        launch?.cosmeticMode === 'reviewed-text' || launch?.holdOnReturn ||
        launch?.returnScope !== undefined || launch?.argumentMode === 'verified-read') problems.push(message);
    else warn(message);
  }
  if (!launch) {
    print('  To preview a launch, replace run with doctor --runtime and keep the same options.');
    checkWrappers(configs, config, parseRuntimeArgs, print, warn);
  } else {
    if (launch.allowUnsignedPins) warn('Unsigned override requested. Verify the trusted baseline before use.');
    if (launch.targetMode === 'observe') warn('Target mismatches only warn. A call may still reach the server.');
    inspectAccess(cwd, launch, config, flags.runtimeAuth, warn, problems);
  }

  const checkRevocation = createRevocationGuard(cwd, launch?.name);
  const tools = Object.keys(pins?.servers?.[launch?.name]?.tools ?? {});
  const denial = checkRevocation(tools.length ? tools.map(call) : call(null));
  if (denial?.reason === 'revocation-state-unavailable') {
    problems.push('[revocation-state-unavailable] Calls would be blocked. Restore a valid .rugsnare/revocations.json and check permissions.');
  } else if (denial) warn(`[${denial.reason}] Revocation blocks some or all calls. Run rugsnare explain ${denial.reason}.`);
  else if (fs.existsSync(file('revocations.json'))) print('  Revocation file is readable. Earlier denials persist in an existing session.');

  if (!active && !fs.existsSync(file('targets.json'))) return;
  let rows;
  try { rows = listTargets(cwd).filter(row => !launch || row.server === launch.name); }
  catch {
    const message = 'Cannot verify target approvals. Check signed pins, .rugsnare/targets.json, and access to target-uses. Run rugsnare target --help.';
    if (active) problems.push(message);
    else warn(message);
    return;
  }
  if (active && !rows.length) {
    problems.push('No signed target approvals for this server. Verify --name and run rugsnare target --help.');
    return;
  }
  print(`  Target approvals in scope: ${rows.length}. Other tools retain their usual checks.`);
  if (rows.length && !active) warn('Target checks default to off. Saved approvals alone do not enable enforcement. See rugsnare explain modes.');
  const reasons = new Map();
  for (const row of rows) {
    const reason = inspectTarget(cwd, row);
    if (reason) count(reasons, reason);
  }
  for (const [reason,n] of reasons) {
    warn(`[${reason}] ${n} approval(s) affected. ${targetReasons[reason][1]}`);
  }
}
