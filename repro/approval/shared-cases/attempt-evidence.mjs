/**
 * Per-attempt evidence after a catalog refresh. Synthetic example by Paraphern,
 * using [RugSnare](https://github.com/Paraphern/rugsnare) toolHash and the
 * adjacent 01, 02 and 05 data. AI-assisted. Run from the repository root with
 * node repro/approval/shared-cases/attempt-evidence.mjs
 *
 * This exercise covers only the attempt binding and missing-input questions
 * in https://github.com/cncf/toc/pull/2369 (R1 and R3). The grant, decision
 * and receiver are local to this process. There is no live host, independent
 * witness, proof of execution, signature check or completeness claim.
 * Each mock window closes synchronously. A count of zero requires a retained
 * window. Missing observations cannot substitute for an empty window.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonicalJson, toolHash } from '../../../product/src/hash.js';

const digest = value => createHash('sha256').update(canonicalJson(value)).digest('hex');
const ref = a => ({
  id: a.id, caller: a.caller, server: a.server, tool: a.tool.name,
  args: digest(a.args), definition: toolHash(a.tool)
});

// One reviewed definition per connection. No new approval is supplied.
// The grant applies to the selected tool, not its siblings in the catalog.
function run(a, policy) {
  const request = ref(a);
  const allow = request.definition === policy.approvedDefinition;
  const decision = { request, policy: digest(policy), result: allow ? 'allow' : 'block' };
  const received = [];
  const mock = call => received.push(ref(call));
  if (allow) mock(a);
  const window = { attempt: a.id, closed: true, received };
  return { a, policy, decision, window };
}

// Assess decision and receipt separately. Neither field fills in the other.
function read({ a, policy, decision, window }) {
  if (!a?.tool || !a.args || !a.id || !a.caller || !a.server) {
    return { verdict: 'incomplete', receipts: 'incomplete' };
  }
  const expected = ref(a);
  const matches = request => canonicalJson(request) === canonicalJson(expected);
  let verdict = 'incomplete';
  if (policy?.approvedDefinition && decision?.request && decision.policy && decision.result) {
    const rule = expected.definition === policy.approvedDefinition ? 'allow' : 'block';
    verdict = matches(decision.request) && decision.policy === digest(policy)
      && decision.result === rule ? decision.result : 'conflict';
  }
  let receipts = 'incomplete';
  if (window?.closed && Array.isArray(window.received)) {
    receipts = window.attempt === a.id && window.received.every(matches)
      ? window.received.length : 'conflict';
  }
  return { verdict, receipts };
}

for (const id of ['01', '02', '05']) {
  const c = JSON.parse(readFileSync(new URL('./' + id + '.json', import.meta.url), 'utf8'));
  const call = c.input.call;
  const select = tools => tools.find(t => t.name === call.name);
  const a = { id: id + '/1', caller: 'test-client', server: 'local-mock',
    tool: select(c.before), args: call.arguments };
  const b = { ...a, id: id + '/2', tool: select(c.after) };
  const policy = { rule: 'reuse-while-equivalent/v1', approvedDefinition: toolHash(a.tool) };
  assert.equal(c.case, id);
  assert.equal(c.source.contributor, 'Paraphern');
  const first = run(a, policy);
  const second = run(b, policy);
  const verdict = c.expected.if_prompt_unavailable;
  const receipts = c.expected.second_mock_calls_before_new_approval;
  const check = (patch, v, n) => {
    const result = read({ ...second, ...patch });
    assert.deepEqual(result, { verdict: v, receipts: n });
    return result;
  };

  assert.deepEqual(read(first), { verdict: 'allow', receipts: 1 });
  const retained = check({}, verdict, receipts);
  // A deliberately different descriptor cannot satisfy the old decision binding.
  const changed = { ...b, tool: { ...b.tool, description: b.tool.description + ' (test)' } };
  check({ a: changed }, 'conflict', receipts === 1 ? 'conflict' : 0);
  const noDecision = check({ decision: null }, 'incomplete', receipts);
  const noWindow = check({ window: null }, verdict, 'incomplete');
  check({ a: { ...b, tool: null } }, 'incomplete', 'incomplete');
  check({ policy: null }, 'incomplete', receipts);
  check({ window: { ...second.window, closed: false } }, verdict, 'incomplete');
  check({ policy: { ...policy, rule: 'different' } }, 'conflict', receipts);
  check({ decision: first.decision }, 'conflict', receipts);
  check({ window: first.window }, verdict, 'conflict');
  check({ window: { ...second.window, received: first.window.received } }, verdict, 'conflict');
  if (id === '05') {
    // Same definition and arguments, different attempt. Only the ID distinguishes them.
    assert.equal(toolHash(a.tool), toolHash(b.tool));
    check({ a: { ...b, args: { ...b.args, title: 'Different' } } }, 'conflict', 'conflict');
  }
  console.log(JSON.stringify({ case: id, retained, noDecision, noWindow }));
}
