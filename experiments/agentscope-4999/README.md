# AgentScope Java #4999: same-name contract changes on a catalog refresh

The issue's author describes stale definitions and asks for a refresh event containing added/removed names. The current [registrar test fixture](https://github.com/agentscope-ai/agentscope-java/blob/39269ac1c853c90479858ebb776f8dc20e0a6265/agentscope-harness/src/test/java/io/agentscope/harness/agent/tools/McpServerRegistrarTest.java#L352-L371) mocks one discovered tool named search; the schema here is entirely synthetic, not an extracted server schema. [Current registration code](https://github.com/agentscope-ai/agentscope-java/blob/39269ac1c853c90479858ebb776f8dc20e0a6265/agentscope-harness/src/main/java/io/agentscope/harness/agent/tools/McpServerRegistrar.java#L131-L155) selects names once. The existing registration-result callback is not a contract-diff report. Related PRs #4607 and #3927 were open when checked on 2026-12-17.

## Reproduce

From this directory, with Node.js 22+:

    npm ci --ignore-scripts --no-audit
    node probe.mjs

The script uses released rugsnare@1.7.2's hash and history comparison functions and runs the CLI `impact` command for two previously accepted synthetic caller requests, one with an optional scope. It runs only in a disposable directory; no MCP server, tool, Java runtime, real request or external service is involved. npm ci fetches the pinned dependency.

| Candidate compared with approved baseline | Added/removed tool names | RugSnare drift | Broken examples | impact exit |
|---|---:|---|---:|---:|
| Unchanged | 0/0 | none | 0/2 | 0 |
| Reordered JSON keys | 0/0 | none | 0/2 | 0 |
| Description edit | 0/0 | COSMETIC | 0/2 | 0 |
| Require scope | 0/0 | BREAKING | 1/2 | 1 |
| Restore baseline | 0/0 | none | 0/2 | 0 |

COSMETIC means the description changed without an input schema change; it is not a safety verdict. The required-field case rejects the old query without scope while preserving the explicit-scope request.

## Application to the issue

For a refresh-event regression, keep exactly the same tool name and assert that the observable event includes a changed tool (not simply empty added/removed sets). Use the same input-shape variants to assert that the refreshed model-facing schema matches the candidate. A key-order-only refresh should not be reported as a change in the contract. The script can be adapted to saved, complete listings from the eventual Java fixture to check input compatibility after the implementation lands. It does not prove that Java refreshes, rolls back, filters, or preserves in-flight calls; those require the project's own tests.

Maintainer disclosure: Paraphern maintains RugSnare. OpenAI Codex prepared and ran the synthetic fixture.
