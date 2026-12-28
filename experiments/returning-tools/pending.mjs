// Offline host model only. The proxy cannot see another application's prompt.
// The host supplies validated JSON, original upstream names, a monotonic
// catalog generation and a complete flag that also excludes in-flight refreshes.
import { canonicalJson } from '../../product/src/hash.js';

const id = value => typeof value === 'string' && value.length > 0;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function resolve(state, request) {
  if (!state || !request) return;
  const { generation, complete, upstream, target, scope, policyRevision, tools } = state;
  if (complete !== true || !Number.isSafeInteger(generation) || generation < 0 ||
      ![upstream, target, scope, policyRevision, request.name].every(id) ||
      !object(request.arguments) || !Array.isArray(tools)) return;
  const byName = new Map();
  for (const tool of tools) {
    if (!id(tool?.name) || !object(tool.inputSchema) || byName.has(tool.name)) return;
    byName.set(tool.name, tool);
  }
  const tool = byName.get(request.name);
  if (!tool) return;
  // Compare the entire descriptor, including annotations and the output schema.
  const binding = canonicalJson({ upstream, target, scope, policyRevision, tool, arguments: request.arguments });
  return { generation, binding };
}

export async function pendingCall({ current, request, authorized, awaitApproval, dispatch }) {
  const shown = resolve(current(), request);
  if (!shown || authorized(JSON.parse(shown.binding)) !== true) return false;
  if (await awaitApproval(JSON.parse(shown.binding)) !== true) return false;

  // Resolve again even if the generation did not move. A newer complete list
  // may still identify exactly the same call. Never reuse an earlier list.
  const live = resolve(current(), request);
  if (!live || live.generation < shown.generation || live.binding !== shown.binding) return false;
  // Trusted, synchronous check and immediate handoff. No asynchronous queue.
  if (authorized(JSON.parse(live.binding)) !== true) return false;
  dispatch(JSON.parse(live.binding));
  return true;
}
