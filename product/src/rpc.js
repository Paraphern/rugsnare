import { collectToolPages } from './tool-pages.js';
import { spawn } from 'node:child_process';

/**
 * One-shot MCP stdio conversation: spawn the server, run
 * initialize -> notifications/initialized -> tools/list, return tools.
 * Used by `scan` / `diff` / `approve`. The long-lived proxy lives in proxy.js.
 */

export function fetchTools({ command, args = [], env = {}, cwd, timeoutMs = 15000, clientName = 'rugsnare', captureInit = false, toolsOnly = false }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let buffer = '';
    let settled = false;
    const pending = new Map(); // id -> {resolve}
    const timers = new Set(); // per-request timeout handles - all cleared at finish

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const t of timers) clearTimeout(t);
      timers.clear();
      try { child.stdin.end(); } catch { /* already closed */ }
      try { child.kill(); } catch { /* already gone */ }
      fn(value);
    };

    const timer = setTimeout(
      () => finish(reject, new Error(`MCP server timed out after ${timeoutMs}ms`)),
      timeoutMs
    );

    const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue; // server noise on stdout - forward nothing, stay strict
        }
        if (msg.id !== undefined && pending.has(msg.id)) {
          const { resolve: ok, timer: t } = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(t);
          ok(msg);
        }
      }
    });

    child.on('error', (err) => finish(reject, err));
    // A server can close its input after sending initialize, before the next
    // write. Node emits EPIPE on stdin (not on the ChildProcess); reject the
    // scan rather than crashing the operator process or accepting a baseline.
    child.stdin.on('error', err => finish(reject,
      new Error(`MCP server exited early or closed stdin (${err.code ?? 'write error'})`)));

    child.on('exit', (code) => {
      if (!settled && pending.size > 0) {
        finish(reject, new Error(`MCP server exited early (code ${code})`));
      }
    });

    const request = (method, params) =>
      new Promise((ok, fail) => {
        const id = request.seq = (request.seq ?? 0) + 1;
        const t = setTimeout(() => {
          if (pending.has(id)) {
            pending.delete(id);
            fail(new Error(`No response to ${method}`));
          }
        }, timeoutMs);
        timers.add(t);
        pending.set(id, { resolve: ok, timer: t });
        send({ jsonrpc: '2.0', id, method, params });
      });
    request.seq = 0;

    (async () => {
      const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: clientName, version: '1' } });
      if (init.error) throw new Error(`initialize failed: ${JSON.stringify(init.error)}`);
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      // tools/list may be paginated (nextCursor per the MCP spec) - a missing
      // page would silently produce an incomplete baseline, so we follow the
      // cursor to the end (with a hard cap against malicious loops).
      const tools = await collectToolPages(params => request('tools/list', params));

      if (toolsOnly) return finish(resolve, { tools, initialization:init.result });
      // also fetch prompts and resources (may not be supported by all servers)
      let prompts = [];
      let resources = [];
      try {
        const pr = await request('prompts/list', {});
        if (pr?.result?.prompts) prompts = pr.result.prompts;
      } catch { /* server doesn't support prompts - fine */ }
      try {
        const rr = await request('resources/list', {});
        if (rr?.result?.resources) {
          resources = rr.result.resources;
          // R13 full: read the content of each text resource (not just the
          // list envelope). Some servers include text in list; others need
          // a separate resources/read call. Cap at 20 reads to avoid DoS.
          const withText = resources.filter((r) => typeof r.text === 'string' && r.text.length > 0);
          const withoutText = resources.filter((r) => !(typeof r.text === 'string' && r.text.length > 0));
          const toRead = withoutText.slice(0, 20);
          for (const r of toRead) {
            if (!r.uri) continue;
            try {
              const rd = await request('resources/read', { uri: r.uri });
              if (rd?.result?.contents?.[0]?.text) {
                r.text = rd.result.contents[0].text;
                if (rd.result.contents[0].mimeType) r.mimeType = rd.result.contents[0].mimeType;
              }
            } catch { /* unreadable resource - envelope pin only */ }
          }
        }
      } catch { /* server doesn't support resources - fine */ }

      finish(resolve, { tools, prompts, resources, ...(captureInit && { initialization: init.result }) });
    })().catch((err) => finish(reject, err));
  });
}
