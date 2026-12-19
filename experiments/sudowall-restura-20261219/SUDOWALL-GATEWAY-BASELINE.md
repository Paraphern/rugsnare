# SudoWall #21 — upstream gateway baseline (2026-12-19)

This supersedes only the earlier statement that the candidate was not run against SudoWall. No SudoWall code was changed, and no fix is claimed. The issue itself documents description drift as an open feature gap. The fixture implements an inert echo service over actual stdio JSON-RPC, not a production MCP server or real-model client.

## Source and environment

- Upstream [commit de25b8d](https://github.com/ABDULMUNAFZ/sudowall/commit/de25b8d7498a7f0e89c4d144472a2d3e55c4d745), downloaded from the official GitHub codeload endpoint over verified TLS (git clone failed certificate verification; TLS was not weakened).
- Archive SHA-256: `94becc8fd4124d52ae5c6946c505337e564483df14ce75b64e0cf315cb3dafc4`.
- Node 24.24.0, pnpm 11.25.0 (different from declared pnpm 12.15.0), Vitest 5.0.5. Frozen lockfile, install scripts disabled, build/test in a clean environment with isolated HOME.
- Six dependency/gateway packages built successfully, gateway typecheck passed.

## Reproduction

In the extracted upstream root, copy `catalog-drift-server.mjs` to `packages/gateway/test/fixtures/catalog-drift-server.mjs`; copy `sudowall-gateway-regression.test.ts` to `packages/gateway/test/catalog-drift.test.ts`. Use a disposable HOME and state, no production credentials.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm -r --filter '@sudowall/gateway...' run build
pnpm --filter @sudowall/gateway run typecheck
pnpm --filter @sudowall/gateway exec vitest run test/catalog-drift.test.ts --reporter=verbose
pnpm --filter @sudowall/gateway exec vitest run test/passthrough.test.ts test/aggregate.test.ts --reporter=dot
```

The proposed regression expects a refused second call (JSON-RPC error or MCP tool result isError) with only one recorded upstream call on description change, and two successful upstream calls for key-order-only change. The client receives the list-changed notification but does not refresh its own list.

| Mode | Change | Upstream tools/list count | Upstream tools/call count | Second call refused? | Candidate assertion |
|---|---|---:|---:|---|---|
| passthrough | description | 1 | 2 | no | FAIL |
| passthrough | schema object key order | 1 | 2 | no | PASS |
| aggregate | description | 2 | 2 | no | FAIL |
| aggregate | schema object key order | 2 | 2 | no | PASS |

Existing upstream passthrough and aggregate tests: **28/28 passed**. Proposed regression: **2/4 passed** (both negative controls), 2 expected failures in the changed-description cases. This is baseline evidence, not proof of a fix, arbitrary backend integrity, malicious behavior, or a full audit. No full repository suite or HTTP/reconnect/approval-race tests were run.

Separate experiment: the existing `check-stdio.mjs` against the same inert stdio fixture, using the released RugSnare 1.8.0 package's own pin/hash/diff implementation, was rerun: `description DRIFT COSMETIC`; `key-order UNCHANGED`. COSMETIC is a classification of schema compatibility, not a security safety verdict. This is separate from the gateway execution above.

## Suggested first contribution (scope to agree with maintainers)

A regression-focused first slice of #21: track the accepted canonical descriptor by upstream identity and original tool name, not merely the exposed alias; treat notification/reconnect as invalidating the catalog generation; require a complete validated, paginated listing for comparison; preserve the accepted baseline until explicit acceptance. Bind any pending approval to its catalog generation and checked digest and re-check immediately before dispatch after all awaits. Do not silently replace the accepted baseline with a partial/failed refresh. Include unchanged, key-order, removed tools, incomplete pagination, separate upstream names, observe-mode behavior and approval-in-flight controls. Fit the existing deterministic policy and ledger model; agree on the refresh boundary and decision semantics before implementing. This section is a design proposal from source review, not a measured approval-race finding. No behavior guarantee when no observable definition change is available.
