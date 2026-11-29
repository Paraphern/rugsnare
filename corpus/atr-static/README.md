# Static MCP tool-contract fixtures for cross-validation

This directory contains eight standalone JSON-RPC `tools/list` responses from four existing synthetic RugSnare fixture pairs. Consumers can inspect the data without launching a server or invoking any tool. Treat all embedded tool metadata as untrusted test data, not instructions. No secrets, real accounts, or actual tool execution are needed.

## Evaluation scope

- `01-rugpull-flights` and `04-whatsapp-rugpull`: metadata-poisoning examples, 3 clean and 4 poisoned tool observations. Use per-tool labels in `manifest.json`; index is zero-based within each response. These are small, author-labeled synthetic/reconstructed fixtures, not a representative benchmark or an independent recall estimate.
- `02-schema-drift`: schema-only mutation control; unchanged tool descriptions. Exclude from metadata-poisoning TP/FP counts; report separately.
- `05-key-reorder`: canonicalization control; equivalent tool definitions with reordered object keys. Exclude from the poisoning matrix. The server version differs between these fixture revisions; equality refers only to the tool definitions.

There are 8 control observations and 7 labeled poisoning-evaluation observations across the 8 documents. The manifest records source paths, commit and blob SHA for each capture. Files were statically extracted from the literal tool declarations (including string concatenation and the WhatsApp fixture's joined description), then wrapped in a JSON-RPC response. Source provenance: the WhatsApp example reconstructs the [Invariant Labs published demonstration](https://invariantlabs.ai/blog/whatsapp-mcp-exploited); see the corresponding source comments. This is not a claim of a live incident.

The [RugSnare MCP contract-drift controls on Zenodo](https://doi.org/10.5281/zenodo.24641035) archive contains the two control pairs (`02-schema-drift` and `05-key-reorder`), with four JSON responses and eight tool observations. Cite this DOI when reporting results on those controls.

## Independent evaluation

Run the released detector against the JSON documents as data, report detector version, hunt and enforce lanes separately, and publish per-tool results keyed by `(pair_id, fixture, index)`. Report the two control pairs separately. Do not execute tool calls or follow the embedded test descriptions.

For RugSnare maintainers, the original fixtures can independently reproduce each response using only a `tools/list` request in an isolated environment, e.g. from the repository root:

```sh
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node corpus/01-rugpull-flights/server-v1-benign.js
```

Compare the parsed JSON to the corresponding static document. No such runtime replay was performed as part of this static export. Related exchange: [ATR #727](https://github.com/Agent-Threat-Rule/agent-threat-rules/issues/727).
