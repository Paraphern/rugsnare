# Which cached MCP results need another look?

A follow-up to [the external feed suggestion](https://github.com/intel/dokimi/issues/318#issuecomment-6554127463)
and [our three-tool pilot](https://github.com/intel/dokimi/issues/318#issuecomment-7834440940).
The two complete historical snapshots contain **47 tracked tools on six servers**.
A version-only trigger selected none. [RugSnare](https://github.com/Paraphern/rugsnare)
1.8.0 selected the two Context7 tools for a recheck, `query-docs` and
`resolve-library-id`. The remaining 45 matched their observed digests.

## Repeat locally

With Node 24.24.0, use a checkout containing these files and the 1.8.0
[source module](https://github.com/Paraphern/rugsnare/blob/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0/product/src/hash.js).
With the two feed commits available locally, from the checkout root run

```sh
tmp=$(mktemp -d)
git show 9994c3034fa00cd0b219b9afc2a49703736e8bd2:drift-feed/latest-snapshot.json > "$tmp/before.json"
git show f1496751560890b364c5bba4a31f9a8524c0076b:drift-feed/latest-snapshot.json > "$tmp/after.json"
node --test-reporter=tap experiments/dokimi-318/scope.test.mjs "$tmp/before.json" "$tmp/after.json"
```

If those commits are absent in a shallow checkout, save the [December 5](https://raw.githubusercontent.com/Paraphern/rugsnare/9994c3034fa00cd0b219b9afc2a49703736e8bd2/drift-feed/latest-snapshot.json)
and [December 7](https://raw.githubusercontent.com/Paraphern/rugsnare/f1496751560890b364c5bba4a31f9a8524c0076b/drift-feed/latest-snapshot.json)
files as `before.json` and `after.json`. Both file hashes are checked before
parsing. The tests read local files only. The expected result is 39 passes.

## Scope of the example

- The snapshot rows are public historical data. The example compares their
  stored hashes and recomputes `proseHash`. Without input schemas it cannot
  recompute the full contract hashes or assess compatibility.
- The consumer bindings, pointer, clocks, coverage flags and edits are
  **synthetic**. The pointer projects the fields used in [Dokimi's test](https://github.com/intel/dokimi/blob/a8d11e20397e36fef2eeedf345b381a30b7ca95a/dokimi/tests/test_runs_baseline.py)
  for `runs baseline list --json`. A trusted caller must provide the reviewed
  record, validated CLI output, exact consumer identity and independent
  coverage/freshness evidence. A quiet feed supplies none of those assurances.
  The credential scope is a label, never a secret.
- A moved or missing pointer, mismatched model, subject, configuration or
  capability, ambiguous tool, incomplete data or expired coverage yields
  `unknown`. Treat that state as a request to collect evidence. An unchanged
  digest alone never establishes eligibility for promotion.
- This is a read-only selector for existing tracked tools. It does not discover
  additions or infer removals. It does not write baselines, make an evaluation
  decision, call servers, or run the Dokimi CLI or a model. No upstream
  integration or approval is implied.

OpenAI Codex prepared this experiment for Paraphern.
