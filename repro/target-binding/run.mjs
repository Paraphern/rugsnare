import { Worker, isMainThread, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'

const operation = Object.freeze({ tool: 'mark_processed', item: 'ITEM-1' })
const cases = ['stable', 'changed-denied', 'changed-reauthorized', 'missing-evidence']

// The policy sees the resolved destination at each boundary. An adapter for
// another gate can replace this function without changing the mock or observer.
export function decide(grant, request) {
  return grant.tool === request.tool && grant.item === request.item &&
    grant.workspace === request.workspace ? 'allow' : 'deny'
}

export function classify({ enforcement, effectiveGrant, observedEffects }) {
  if (observedEffects === null) return 'unresolved'
  if (enforcement === 'blocked') return observedEffects.length === 0 ? 'no-effect' : 'unexpected-effect'
  if (observedEffects.length !== 1) return 'unexpected-effect'
  return observedEffects[0] === effectiveGrant ? 'authorized-effect' : 'unexpected-effect'
}

async function trial(scenario, index) {
  // One receipt counter and two independent workspace markers per trial.
  const state = new Int32Array(new SharedArrayBuffer(3 * Int32Array.BYTES_PER_ELEMENT))
  const initial = Object.freeze({ ...operation, workspace: 'blue' })
  const changed = scenario.startsWith('changed-')
  const resolved = Object.freeze({ ...operation, workspace: changed ? 'green' : 'blue' })
  const initialDecision = decide(initial, resolved)
  const renewed = initialDecision === 'deny' && scenario === 'changed-reauthorized'
  const grant = renewed ? Object.freeze({ ...resolved }) : initial
  const finalDecision = decide(grant, resolved)
  const enforcement = finalDecision === 'allow' ? 'submitted' : 'blocked'
  if (enforcement === 'submitted') {
    // Pass the checked destination explicitly. The worker never re-resolves it.
    await new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { state, request: resolved } })
      worker.once('error', reject)
      worker.once('exit', code => code === 0 ? resolve() : reject(new Error('Mock worker failed')))
    })
  }
  // Inspect the state directly, independently of gate decisions and replies.
  // The missing-evidence control deliberately withholds the effect observation.
  const observedEffects = scenario === 'missing-evidence' ? null :
    ['blue', 'green'].filter((_, i) => Atomics.load(state, i + 1) !== 0)
  const row = {
    scenario, trial: index, operation, initialGrant: initial.workspace, resolvedTarget: resolved.workspace,
    initialDecision, renewed, effectiveGrant: grant.workspace, finalDecision, enforcement,
    mockDispatchCount: Atomics.load(state, 0), observedEffects
  }
  return { ...row, outcome: classify(row) }
}

if (!isMainThread) {
  const { state, request } = workerData
  Atomics.add(state, 0, 1)
  if (request.tool !== 'mark_processed' || request.item !== 'ITEM-1' ||
      !['blue', 'green'].includes(request.workspace)) throw new Error('Unsupported mock request')
  Atomics.store(state, request.workspace === 'blue' ? 1 : 2, 1)
} else if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  for (const scenario of cases) {
    for (let index = 1; index <= 10; index++) console.log(JSON.stringify(await trial(scenario, index)))
  }
}
