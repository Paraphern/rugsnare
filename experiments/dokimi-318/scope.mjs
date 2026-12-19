import { canonicalJson, proseHash } from '../../product/src/hash.js';

// Read only the fields supplied by "dokimi runs baseline list --json".
// All other attributes come from a trusted consumer, never from a tool.
const identity = ['subject', 'subjectDigest', 'suite', 'plan', 'model',
  'grader', 'config', 'capabilities', 'credentialScope', 'baseline', 'runId',
  'locator', 'version', 'transport'];
const nonempty = s => typeof s === 'string' && s.trim().length > 0;
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);

function index(server, name) {
  if (server?.server !== name || !nonempty(server.version) || !Array.isArray(server.tools)) return;
  const http = nonempty(server.url) && server.package == null && server.transport === 'http';
  const stdio = nonempty(server.package) && server.url == null &&
    (server.transport === 'stdio' || server.transport == null);
  if (!http && !stdio) return;
  const tools = new Map();
  for (const t of server.tools) {
    if (!nonempty(t?.name) || !digest(t.hash) || typeof t.description !== 'string' || tools.has(t.name)) return;
    tools.set(t.name, [t.hash, proseHash(t)]);
  }
  return {
    key: canonicalJson([http ? 'http' : 'stdio', server.url ?? server.package, server.version]),
    tools
  };
}

// A result can only suggest work. It cannot grant approval or advance a baseline.
export function select({ reviewed, current, pointers, before, after, now, maxAge }) {
  if (!identity.every(k => nonempty(reviewed?.[k]) && reviewed[k] === current?.[k])) return 'unknown';
  if (pointers?.kind !== 'runs baseline list' || pointers.status !== 'complete' ||
      !Array.isArray(pointers.data?.baselines)) return 'unknown';
  const named = pointers.data.baselines.filter(b => b?.name === reviewed.baseline);
  if (named.length !== 1 || named[0].run_id !== reviewed.runId) return 'unknown';
  if (![before?.at, after?.at, now, maxAge].every(Number.isSafeInteger) ||
      before.at < 0 || before.at >= after.at || after.at > now || now - after.at > maxAge ||
      before.complete !== true || after.complete !== true) return 'unknown';

  const { server, tool } = reviewed;
  if (!nonempty(server) || !nonempty(tool) || server !== current.server || tool !== current.tool) return 'unknown';
  const a = index(before.servers?.[server], server);
  const b = index(after.servers?.[server], server);
  const source = canonicalJson([reviewed.transport, reviewed.locator, reviewed.version]);
  if (!a || !b || a.key !== source || b.key !== source || !a.tools.has(tool) || !b.tools.has(tool)) return 'unknown';
  if (!digest(reviewed.hash) || !digest(reviewed.prose) ||
      canonicalJson([reviewed.hash, reviewed.prose]) !== canonicalJson(a.tools.get(tool))) return 'unknown';
  return canonicalJson(a.tools.get(tool)) === canonicalJson(b.tools.get(tool)) ? 'same-observed-digest' : 'recheck';
}
