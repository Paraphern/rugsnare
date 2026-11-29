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

## Replay the controls with the released CLI

From the repository root in a POSIX shell with Node.js and npm, pin v1 and compare v2 for each pair. Each run uses its own temporary directory and pin store. The calendar fixture uses CommonJS and the notes fixture uses ES modules.

```sh
run_pair() (
  source_dir="$PWD/corpus/$1"
  cd "$(mktemp -d)" || exit 2
  printf '{"mcpServers":{"demo":{"command":"node","args":["fixture.%s"]}}}\n' "$3" > mcp.json
  cp "$source_dir/server-v1-benign.js" "fixture.$3" || exit 2
  npx --yes rugsnare@1.6.1 scan --config mcp.json || exit 2
  cp "$source_dir/$2" "fixture.$3" || exit 2
  npx --yes rugsnare@1.6.1 diff --config mcp.json
)
run_pair 02-schema-drift server-v2-schema.js cjs
echo "schema drift exit=$?"
run_pair 05-key-reorder server-v2-reordered.js mjs
echo "key reorder exit=$?"
```

Version 1.6.1 reports `added required parameter 'session' (object) [tighten]` for `list_events` and `narrowed enum of 'mode': removed write [tighten]` for `update_event`. Both are graded BREAKING (diff exit 1). The notes pair reports `rugsnare diff: clean` (diff exit 0). The four parsed `tools/list` responses were also compared with their corresponding JSON documents in the Zenodo archive.
