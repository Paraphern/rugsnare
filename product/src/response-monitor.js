import {checkResults} from './impact.js';
import {logEvent} from './events.js';

// One upstream session. HTTP holds the ticket in its POST closure. Stdio uses IDs.
export function responseMonitor(config, server, cwd) {
  if (config?.checkResults !== true) return null;
  let catalog = new Map(), generation = 0;
  const pending = new Map();
  function invalidate() { generation++; catalog = new Map(); }
  function begin(msg) {
    if (msg?.method === 'initialize') { pending.clear(); invalidate(); }
    if (!['string','number'].includes(typeof msg?.id)) return;
    if (msg.method === 'tools/list') {
      invalidate();
      return {id:msg.id, generation, partial:msg.params?.cursor != null};
    }
    if (msg.method === 'tools/call' && catalog.has(msg.params?.name))
      return {id:msg.id, descriptor:catalog.get(msg.params.name)};
  }
  function finish(ticket, msg) {
    if (!ticket || ticket.id !== msg?.id || msg.method || msg.error || !msg.result) return;
    if (!ticket.descriptor) {
      const {tools,nextCursor} = msg.result;
      if (ticket.generation !== generation || ticket.partial || nextCursor != null ||
          !Array.isArray(tools) || tools.length > 1000) return;
      const next = new Map();
      for (const t of tools) {
        if (typeof t?.name !== 'string' || !t.name || next.has(t.name)) return;
        next.set(t.name,{name:t.name,outputSchema:t.outputSchema});
      }
      catalog = next;
      return;
    }
    const {name,outputSchema} = ticket.descriptor;
    if (outputSchema === undefined || msg.result.isError === true) return;
    let status='unknown', reason='evaluation-error';
    try {
      [{status,reason}] = checkResults({tools:[ticket.descriptor]},
        [{id:'observed',tool:name,result:msg.result}]);
    } catch { /* advisory only */ }
    if (status !== 'accepted') logEvent({kind:'response-contract',server,tool:name,status,reason},cwd);
  }
  return {begin,finish,
    send(msg) {
      if (!msg?.method) return;
      const ticket = begin(msg);
      if (pending.has(msg.id)) { pending.delete(msg.id); return; }
      if (!ticket) return;
      if (pending.size >= 256) pending.delete(pending.keys().next().value);
      pending.set(ticket.id,ticket);
    },
    receive(msg) {
      if (msg?.method === 'notifications/tools/list_changed') invalidate();
      if (msg?.method || !pending.has(msg?.id)) return;
      const ticket = pending.get(msg.id);
      pending.delete(msg.id);
      finish(ticket,msg);
    }
  };
}
