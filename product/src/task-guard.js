import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { requestId, rpcError } from './diagnostics.js';
import { responseStatus } from './call-evidence.js';
import { presentationHash, toolHash, outputHash, canonicalJson } from './hash.js';
import { instructionsDigest } from './instructions.js';
import { routeChanged } from './tool-return.js';
import { catalogQuarantine } from './catalog-quarantine.js';
import { validToolPage } from './tool-pages.js';
import { logEvent } from './events.js';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validKey = id => typeof id === 'string' && id.length > 0 && id.length <= 1024;
const maxEntries = 4096;

// Use a separate, complete snapshot for a task. In particular, never infer an
// approval from the filtered list shown to a client, or from a partial page.
function append(page, result, cursor) {
  if (!validToolPage(result) || !page || page.next !== (cursor ?? undefined)) return false;
  for (const tool of result.tools) {
    if (!validKey(tool?.name) || !record(tool.inputSchema) ||
        (tool.description !== undefined && typeof tool.description !== 'string') ||
        page.tools.size >= 10000 || page.tools.has(tool.name)) return false;
    page.tools.set(tool.name, presentationHash(tool));
  }
  const next = result.nextCursor;
  if (next != null) {
    if (typeof next !== 'string' || !next || page.cursors.size >= 99 || page.cursors.has(next)) return false;
    page.cursors.add(next);
  }
  page.next = next;
  return true;
}
const newPage = () => ({ tools: new Map(), cursors: new Set() });

// One instance belongs to one named upstream and local proxy. Never persist
// handles or let a new initialize inherit a previous session's task IDs.
export function createSessionGuard({ guardInstructions, guardTasks, access,
  server, transport, cwd, proxySessionId, quarantineScope, checkTool, requestPage }) {
  if (!guardInstructions && !guardTasks) return null;
  const pin = Object.hasOwn(access.pins.servers, server) && access.pins.servers[server];
  if (!record(pin) || !record(pin.tools)) throw new Error('No signed server baseline for this guard.');
  const expected = pin.instructionsHash;
  let epoch = 0, ready = !guardInstructions, revision = 0, collecting;
  let catalog = new Map(), complete = false;
  const tasks = new Map();
  const outstanding = new Map(), seen = new Set();

  function event(status, reason, tool) {
    logEvent({ kind: 'session-guard', server, transport, proxySessionId, status, reason, tool }, cwd);
  }
  function deny(reason, tool) {
    event('blocked', reason, tool);
    if (reason === 'session-changed' || reason === 'task-session-unverified') return rpcError(reason, {
      message: 'A new or incomplete handshake invalidated this request.',
      action: 'Initialize the session. Check outstanding operations before retrying.',
      outcome: 'unknown',
    });
    if (reason === 'instructions-unverified') return rpcError(reason, {
      message: 'Server instructions do not have a matching verified handshake.',
      action: 'Review the signed instructions and initialize the connection again.',
    });
    return rpcError(reason, {
      message: 'The delayed result cannot be linked to a current authorized tool.',
      action: 'Inspect the original task and catalog. Do not resubmit the operation automatically.',
      outcome: 'unknown',
    });
  }

  function invalidate() {
    if (!guardTasks) return;
    complete = false;
    collecting = undefined;
    revision++;
  }
  function page(result, cursor) {
    if (!guardTasks) return;
    complete = false;
    revision++;
    if (cursor == null) collecting = newPage();
    try {
      if (!append(collecting, result, cursor)) return invalidate();
      for (const tool of result.tools) {
        const signed = Object.hasOwn(pin.tools, tool.name) && pin.tools[tool.name];
        if (!signed?.approved || signed.hash !== toolHash(tool) ||
            (signed.outputHash ?? null) !== outputHash(tool) || routeChanged(signed, tool) ||
            canonicalJson(signed.annotations ?? null) !== canonicalJson(tool.annotations ?? null) ||
            (Object.hasOwn(tool, 'execution') && !Object.hasOwn(signed, 'presentationHash')))
          collecting.tools.set(tool.name, null);
      }
      if (collecting.next != null) return;
      // Preserve object identity only across continuously matching catalogs.
      // A disappearance or edit followed by a return cannot revive an old task.
      const current = new Map();
      for (const [name, digest] of collecting.tools) {
        if (!digest) continue;
        const previous = catalog.get(name);
        current.set(name, previous?.digest === digest ? previous : { digest });
      }
      catalog = current;
      collecting = undefined;
      complete = true;
    } catch { invalidate(); }
  }

  function valid(task) {
    if (!task || !complete || task.epoch !== epoch || !ready ||
        task.descriptor !== catalog.get(task.tool) || performance.now() >= task.until)
      return false;
    return !checkTool(task.tool);
  }
  function begin(msg) {
    if (!msg?.method) return {};
    const id = requestId(msg), method = msg.method;
    const init = method === 'initialize';
    const result = guardTasks && method === 'tasks/result';
    const call = guardTasks && method === 'tools/call';
    if (id === null && (init || result || (call && msg.params?.task !== undefined)))
      return { error: rpcError('invalid-request') };
    if (transport === 'stdio' && id !== null && (seen.has(id) || seen.size >= maxEntries))
      return { error: rpcError('invalid-request', { action: 'Use unique request IDs and reconnect after 4096 requests.' }) };
    if (init) {
      epoch++;
      ready = false;
      tasks.clear();
      catalog.clear();
      invalidate();
    } else if (!ready) {
      return { error: deny(guardInstructions ? 'instructions-unverified' : 'task-session-unverified') };
    }
    const token = { method, id, epoch };
    if (result) {
      const key = msg.params?.taskId;
      token.task = validKey(key) && tasks.get(key);
      token.key = key;
      if (!valid(token.task)) return { error: deny('task-unverified', token.task?.tool) };
    }
    if (call) {
      const tool = msg.params?.name;
      const descriptor = catalog.get(tool);
      const signed = Object.hasOwn(pin.tools, tool) && pin.tools[tool];
      if (complete && descriptor && signed?.approved === true &&
          (!Object.hasOwn(signed, 'presentationHash') || signed.presentationHash === descriptor.digest)) {
        token.submission = { epoch, tool, descriptor, until: Infinity, started: performance.now() };
      }
      if (msg.params?.task !== undefined && (!record(msg.params.task) || !token.submission || tasks.size >= maxEntries))
        return { error: deny('task-unverified', tool) };
    }
    return token;
  }
  function sent(token) {
    if (token?.method && token.id !== null) {
      seen.add(token.id);
      outstanding.set(token.id, token);
    }
  }
  function take(msg) {
    if (!msg || Object.hasOwn(msg, 'method')) return;
    const token = outstanding.get(msg.id);
    outstanding.delete(msg.id);
    return token;
  }
  function finish(token, reply) {
    if (!token?.method) return;
    const status = responseStatus(reply, token.id);
    if (token.epoch !== epoch) return deny('session-changed');
    if (token.method === 'initialize') {
      if (status !== 'result-received' || !record(reply.result))
        return deny(guardInstructions ? 'instructions-unverified' : 'task-session-unverified');
      if (guardInstructions) {
        try {
          if (instructionsDigest(reply.result) !== expected) return deny('instructions-unverified');
        } catch { return deny('instructions-unverified'); }
        event('verified', 'instructions-matched');
      }
      ready = true;
    }
    if (guardTasks && token.method === 'tools/call' && reply?.result?.task !== undefined) {
      const task = token.submission, handle = reply.result.task, key = handle?.taskId;
      const ttl = handle?.ttl;
      if (validKey(key) && tasks.has(key)) {
        tasks.set(key, null); // An ambiguous handle belongs to neither submission.
        return deny('task-id-conflict', task?.tool);
      }
      if (status !== 'result-received' || !validKey(key) || !valid(task) || tasks.size >= maxEntries ||
          (ttl != null && (!Number.isSafeInteger(ttl) || ttl <= 0))) return deny('task-unverified', task?.tool);
      if (ttl != null) task.until = task.started + ttl;
      tasks.set(key, task);
      event('bound', 'task-submitted', task.tool);
    }
    if (token.task) {
      const related = reply?.result?._meta?.['io.modelcontextprotocol/related-task'];
      if (!status || (related !== undefined && related?.taskId !== token.key))
        return deny('task-unverified', token.task.tool);
    }
  }

  // The result is buffered locally while fresh pages are obtained. No extra
  // tools/call is made. Private pages can deny release, never grant new access.
  async function verifyResult(token) {
    const { task, key } = token;
    const at = revision;
    const fresh = newPage();
    const scope = catalogQuarantine(quarantineScope, pin, () => {});
    const current = () => at === revision && tasks.get(key) === task && valid(task);
    try {
      do {
        if (!current()) return deny('task-unverified', task.tool);
        const cursor = fresh.next;
        const id = 'rugsnare-task-' + randomUUID();
        const reply = await requestPage({ jsonrpc: '2.0', id, method: 'tools/list',
          params: cursor === undefined ? {} : { cursor } });
        if (responseStatus(reply, id) !== 'result-received' || !append(fresh, reply.result, cursor))
          return deny('task-catalog-unverified', task.tool);
        scope?.page(reply.result.tools, cursor, fresh.next);
      } while (fresh.next != null);
      if (!current()) return deny('task-unverified', task.tool);
      // A private read can also establish a gap for another pending task.
      // Invalidate every affected binding, including concurrent result reads.
      for (const [name, descriptor] of catalog) {
        if (fresh.tools.get(name) !== descriptor.digest) catalog.delete(name);
      }
      if (!catalog.has(task.tool) || scope?.reason(0, 0)) {
        tasks.set(key, null);
        return deny('task-contract-changed', task.tool);
      }
      token.verified = at;
    } catch { return deny('task-catalog-unverified', task.tool); }
  }
  function release(token) {
    if (token.verified !== revision || tasks.get(token.key) !== token.task || !valid(token.task))
      return deny('task-unverified', token.task.tool);
    event('verified', 'task-result', token.task.tool);
  }
  return { begin, sent, take, finish, invalidate, page, verifyResult, release };
}
