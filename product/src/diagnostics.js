// The same reason and next step reach a terminal, a JSON-RPC client and its UI.
// Keep this vocabulary independent of wire codes and never interpolate call data.
const review = 'Review the definition with rugsnare diff. Only approve the server after checking all its changes, then restart the proxy.';
const operator = 'Ask the operator to review .rugsnare/revocations.json. Revocations stay active until a new proxy session.';
const checkOutcome = 'Check the server and its audit log before retrying. Repeating a write could apply it twice.';
const messages = {
  'profile-denied': ['Blocked by access restrictions. This tool is outside the active profile.', 'Ask the operator to check the server and tool in .rugsnare/access-profiles.json.'],
  'no-signed-approval': ['Blocked by access restrictions. This tool has no approved signed baseline.', review],
  'invalid-approval-time': ['Blocked by access restrictions. The approval timestamp is missing, invalid or in the future.', 'Check the system clock and the signed baseline before renewing approval.'],
  'approval-expired': ['Blocked by access restrictions. The signed approval has expired.', review],
  'revocation-state-unavailable': ['Blocked because the revocation state is missing, unreadable, invalid or over its limit.', 'Restore a valid .rugsnare/revocations.json and check file access. Prior denials stay active for this session.'],
  'server-revoked': ['Emergency revocation blocks every tool on this server.', operator],
  'tool-revoked': ['Emergency revocation blocks this tool.', operator],
  'tool-unapproved': ['Tool is quarantined or has not been approved. No approved definition is available for this name.', review],
  'contract-changed': ['Tool is quarantined because its definition differs from the approved version.', review],
  'catalog-changed': ['The operator selected catalog quarantine. The tool set or a material definition changed.', review],
  'catalog-refreshing': ['Tool is quarantined while the server catalog refreshes.', 'Wait for rediscovery to finish, then check tools/list before trying again.'],
  'catalog-unavailable': ['Tool is quarantined because the catalog refresh failed or timed out.', 'Check the server and reconnect to obtain a complete catalog.'],
  'tool-returned': ['This approved tool disappeared from a complete catalog and is held for this proxy session.', 'Ask the operator to check the server identity, access scope and current definition before restarting the proxy.'],
  'tool-absent': ['Tool is quarantined because the refreshed catalog does not authorize this name.', 'Refresh tools/list and check the server and tool name.'],
  'tool-undeclared': ['Tool was never listed in tools/list. The server has not declared it to this session.', 'Refresh tools/list and verify the exact tool name with the operator.'],
  'tool-disabled': ['The operator disabled this tool in policies.json.', 'Ask the operator to review the disabled list before using the tool.'],
  'policy-denied': ['Tool call blocked by policy.', 'Check the inputs and ask the operator to review the matching rule in policies.json or the built-in rules.'],
  'policy-approval-required': ['Tool call blocked by policy. This action requires human approval.', 'Stop and ask the operator to review the rule. The proxy does not open a confirmation dialog.'],
  'budget-exceeded': ['Call budget exceeded.', 'Stop automatic retries. Check for a loop and review the session limit with the operator.'],
  'batch-rejected': ['JSON-RPC batch requests are not supported in enforce mode.', 'Send each request separately.', -32600],
  'access-auth-required': ['The local proxy requires a valid access credential.', 'Configure the client with the local profile bearer token. Keep upstream credentials separate.', -32000],
  'cross-origin-rejected': ['Cross-origin requests are not permitted.', 'Connect directly from a trusted local client to the printed loopback address.', -32000],
  'request-too-large': ['This HTTP request exceeds 5 MiB.', 'Reduce its size before sending it again.', -32600],
  'invalid-json': ['The request is not valid JSON.', 'Check the JSON encoding and send a complete request.', -32700],
  'invalid-request': ['The proxy expected a JSON-RPC object.', 'Check the request format and the client transport.', -32600],
  'proxy-fail-closed': ['The proxy could not complete its checks. The request was blocked in fail-closed mode.', 'Check the request format, configuration and operator logs before retrying.'],
  'upstream-start': ['The local MCP server could not start.', 'Check the command, working directory, PATH and executable permissions, then restart the proxy.', -32603, 'not-started'],
  'upstream-unknown': ['No reliable response was available. The operation may have run.', checkOutcome, -32603, 'unknown'],
  'upstream-timeout': ['The upstream response timed out. The operation may have run.', checkOutcome, -32603, 'unknown'],
  'upstream-mismatch': ['The upstream response did not match the request ID. The operation may have run.', checkOutcome, -32603, 'unknown'],
  'upstream-too-large': ['The upstream response exceeded 5 MiB. The operation may have run.', checkOutcome, -32603, 'unknown'],
};

export const diagnosticCodes = Object.keys(messages);

export function rpcError(reason, options = {}) {
  const [detail, next, defaultCode = -32603, defaultOutcome = 'blocked'] =
    Object.hasOwn(messages, reason) ? messages[reason] : messages['proxy-fail-closed'];
  const { message = detail, action = next, code = defaultCode, outcome = defaultOutcome } = options;
  return { code, message: `[RUGSNARE] [${reason}] ${message} ${action}`, data: { reason, action, outcome } };
}

// Keep control characters, terminal escapes and formatting delimiters out of
// diagnostic labels. Never use this for argument values or secret fields.
export function label(value) {
  return typeof value === 'string' ? value.slice(0, 100).replace(/[^a-zA-Z0-9._:/-]/g, '?') : '?';
}

export function policyError(denied, approval) {
  const needsReview = !denied.length && approval.length;
  const reason = needsReview ? 'policy-approval-required' : 'policy-denied';
  const matches = (needsReview ? approval : denied).slice(0, 4).map(r => label(r.rule)).join(', ');
  return rpcError(reason, { message: `${messages[reason][0]} Matched rules include ${matches}.` });
}

export function budgetError(cap, count) {
  return rpcError('budget-exceeded', { message: `BUDGET EXCEEDED (cap ${cap} per session, call ${count}).` });
}

export function upstreamError(error) {
  const message = error?.message;
  if (message === 'forward timeout') return rpcError('upstream-timeout');
  if (message === 'response exceeds 5MB limit') return rpcError('upstream-too-large');
  if (message === 'SSE: no matching response id' || message === 'JSON-RPC response id mismatch') {
    return rpcError('upstream-mismatch');
  }
  return rpcError('upstream-unknown');
}

export function quarantineDescription(blocked) {
  const items = blocked.slice(0, 12).map(v => {
    const name = label(typeof v.tool === 'string' ? v.tool : v.tool?.name);
    const status = v.status === 'UNCHANGED' ? 'UNAPPROVED OR CONFLICT' : v.status;
    return `${name} (${status}${v.driftType ? '/' + v.driftType : ''})`;
  });
  const more = blocked.length > items.length ? ' and ' + (blocked.length - items.length) + ' more' : '';
  return `[RUGSNARE] ${blocked.length} tool definition(s) quarantined on this server. ${items.join(', ')}${more}. ` +
    'Changed, new or conflicting definitions require review with rugsnare diff. Disabled tools require operator review of policies.json.' +
    (blocked.some(v => v.status === 'RETURNED') ? ' Review returning tools with the operator before restarting this proxy.' : '');
}

export function requestId(msg) {
  return typeof msg?.id === 'string' || Number.isFinite(msg?.id) ? msg.id : null;
}
