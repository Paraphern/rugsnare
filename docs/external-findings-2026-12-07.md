# External MCP findings — 2026-12-07

Evidence from upstream discussions and pinned source, not a claim of endorsement, adoption or production integration.

## Microsoft Amplifier: external acknowledgement of a compatibility check

- [Issue #345, our test report](https://github.com/microsoft/amplifier/issues/345#issuecomment-7333646331): amplifier-module-tool-mcp 0.3.1 (abfbec2) with MCP SDK 1.24.0 and 2.0.0 in separate environments. The same stubbed session responses preserved tool `inputSchema` and resource MIME type. This did not test the installed 0.2.2 build or live transport.
- [Issue closure and acknowledgement by Joi](https://github.com/microsoft/amplifier/issues/345#issuecomment-7464280814): the participant explicitly confirms that Paraphern's check verifies discovery with both SDK majors, reports the fix in [module PR #11](https://github.com/microsoft/amplifier-module-tool-mcp/pull/11), and leaves acceptance of a proposed fixture to module maintainers. This is acknowledgement of the test, not a Microsoft endorsement of RugSnare or evidence that RugSnare found the original regression.

## Goose: current manifests versus approved historical content

[Goose #13645](https://github.com/aaif-goose/goose/pull/13645), inspected head `70c26659e709a07d5884806a511f4e00024a533e`, is open. The revised PR explicitly excludes approval-on-load and grading changes since the previous approval (it attributes the latter feedback to Paraphern). The current proposal verifies resource size, SHA-256 and frontmatter against the current manifest and marks loaded content untrusted. That checks consistency with the advertised manifest, not persistence of approval for a particular historical digest. Earlier [discussion](https://github.com/aaif-goose/goose/issues/12068#issuecomment-7256755082) describes store-level tests of rewritten instructions across store reopen, but those approval features are deferred in the trimmed PR.

Suggested future regression: approve skill URI U with digest A; restart; the same server advertises and serves content B with a correct new digest; distinguish current-manifest verification from a change relative to approval A. A separate control retains A; another advertises A but serves B (manifest verification should reject). No current-head end-to-end execution or integration is claimed.

## openFDA: an alias can change behavior without adding a schema parameter

[Issue #121](https://github.com/cyanheads/openfda-mcp-server/issues/121#issuecomment-7334475198): our isolated 0.11.1 patch experiment found byte-identical tool descriptors when only the alias was added. The author [confirmed the released alias live in 0.11.2](https://github.com/cyanheads/openfda-mcp-server/issues/121#issuecomment-7457326464).

Source review of [v0.11.1](https://github.com/cyanheads/openfda-mcp-server/blob/v0.11.1/src/mcp-server/tools/definitions/dataframe-query.tool.ts) and [v0.11.2](https://github.com/cyanheads/openfda-mcp-server/blob/v0.11.2/src/mcp-server/tools/definitions/dataframe-query.tool.ts): `inputAliases: { sql: 'query' }` is present in the latter; `query` remains the declared parameter. Its description also adds SELECT-list UNNEST guidance in the actual release. The [release notes](https://github.com/cyanheads/openfda-mcp-server/blob/main/changelog/0.11.x/0.11.2.md) document other changes including count-value intervals and integer skip validation. Do not equate the isolated alias-only result with a byte-identical catalog across the full releases. No fresh package execution is claimed here.

## CUBRID: existing coverage, no redundant contribution needed

[Issue #585 response](https://github.com/cubrid-lab/cubrid-mcp-server/issues/585#issuecomment-7428949236) confirms that the proposed missing/required connection-selector controls were already covered by [PR #592](https://github.com/cubrid-lab/cubrid-mcp-server/pull/592), merged December 5. No claim that RugSnare contributed those tests.

## BrowserOS: transport discovery is not authorization

[Discussion #2758](https://github.com/browseros-ai/BrowserOS/issues/2758#issuecomment-7420286801) reports a third-party test where initialize succeeded without credentials, but a subsequent read-only tool call returned 401. [Pinned transport detection source](https://github.com/browseros-ai/BrowserOS/blob/7c3010ecde32ea7eeb1ae9b866f5aa01d645f00b/packages/browseros-agent/apps/server/src/lib/mcp-transport-detect.ts) classifies both JSON/SSE HTTP 200 and HTTP 401 on initialize as Streamable HTTP, and caches transport selection, not authorization. Keep transport detection, credential resolution and authorized tool access separate. This is not a demonstrated RugSnare Vault integration. No production credentials or network probes were used for this review.
