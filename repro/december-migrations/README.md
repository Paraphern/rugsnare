# December 2026 MCP compatibility checks

RugSnare version: 1.7.2. The two captures in each numbered example have different provenance. The data file identifies the source for each. All service tests used local synthetic data.

- CardDAV #38: comparison of real SDK tool registrations from the base and head of PR #40. All six expected pairs present; four of the six also had three false candidate pairs each. Each expected pair has the same input schema after deleting documentation-only description/title fields. No DAV operations were executed. To capture, copy capture.ts to each checkout root, install locked dependencies, then run node --import tsx capture.ts.
- Hadron #3579: reconstructed name-only delta using the public CI hunk and checked-in manifest, including both MCP and runner names. 106 → 107, added hadron_check_node_schema. No removed name or published argument schema in this input.
- OpenFDA #121: published 0.11.1 plus its locally patched counterpart, mcp-ts-core 0.13.25. One loopback record staged through openfda_search_recalls, real DuckDB query over stdio. Adding inputAliases for sql changes the call result even though the query tool descriptor remains byte-identical.
- OpenLEG #1072: a design preview based on nine public definitions and one operator read tool. For the four suggested renames RugSnare returned one candidate each when descriptions and shapes were preserved. The candidate names are hypothetical; response markers require separate execution tests.
- FraiseQL #2736: five projected inputs compare string vs object schema alternatives, not a database or released fix. An empty orderBy array passes both schemas. Nonempty examples distinguish them. The derived-input and FieldType::Json fallback paths in query.rs are different.
- Agent Router #3127: all 24 permutations of a four-field test definition yield the same per-tool hash. Changing refresh from boolean to string changes the hash. Proxy and linked PR #3131 were not run.
- Copilot SDK #2935: on the issue's synthetic definition the RugSnare per-tool hash detects dropping the input schema together with other fields. The title-only and readOnlyHint-only controls do not affect that hash. The executing session was not measured.
- Aide #934: 79 unique old/new name pairs in the explicit map. Offline name comparison cannot establish 30 days of zero use. The maintainer requested waiting until December 29.
- Cloudflare #3458: in a synthetic output-schema control RugSnare impact reports a previously unknown example accepted under the added schema. This does not exercise the Workers validator. Fix and regression coverage are already proposed in #3459.
- OSA #775: log diagnosis, not a RugSnare finding. Two MCP tools reported D1 overload; the independent CPython recipe failed on HTTP 500 for the Zarr index. No removed tool established.

## Reproduce the offline runs

Install rugsnare@1.7.2 and run python3 replay.py /absolute/path/to/rugsnare. Inputs are in cases.json. The script emits the raw RugSnare output for each selected case. Cases without actual before/after catalogs are labeled.

## Reproduce the OpenFDA behavior check

In an empty probe/ directory install @cyanheads/openfda-mcp-server@0.11.1, @cyanheads/mcp-ts-core@0.13.25, @oven/bun-linux-x64 and @modelcontextprotocol/sdk@1.29.0. Copy stage.mjs there. Run node stage.mjs. In a separate disposable copy add inputAliases: { sql: 'query' } beside the query tool's input definition in dist/mcp-server/tools/definitions/dataframe-query.tool.js and repeat. The local HTTP fixture supplies one record. Rows should be identical under query and sql after the patch; conflicting inputs and omitted inputs should still fail. The captured snapshot is written one directory above probe/.

## Control hashes and upstream context

Run node hash-controls.mjs /path/to/node_modules/rugsnare/src/hash.js to replay the Agent Router and Copilot controls. For order-control the last element changes a type. For field-controls the cases are original, title-only, annotation-only and complete three-field omission.

- https://github.com/theagentrouter/agent-router/issues/3127 (source ed9813a2ada7)
- https://github.com/cloudflare/agents/issues/3458 (source 6201c11ea5a4)
- https://github.com/guchi-apps/aide/issues/934 (source 2908bf9c6d70)
- https://github.com/langmail/carddav-mcp/issues/38 (source cf9ec7f98f76)
- https://github.com/microsoft/copilot-sdk/issues/2935 (source 9f6c6071e43f)
- https://github.com/fraiseql/fraiseql/issues/2736 (source 5f491ec1b7c0)
- https://github.com/hadron-memory/hadron-cli/issues/3579 (source 596dc01124a1)
- https://github.com/cyanheads/openfda-mcp-server/issues/121 (source cc3f68217b61)
- https://github.com/Open-LEG-ch/openleg/issues/1072 (source c177bc9b4e63)
- https://github.com/OpenScience-Collective/osa/issues/775 (source 4957bfdca346)
