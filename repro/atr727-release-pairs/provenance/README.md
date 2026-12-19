# Keeping the release identity in tool rows

The [ATR corpus discussion](https://github.com/Agent-Threat-Rule/agent-threat-rules/issues/727#issuecomment-7857652230)
proposes carrying release IDs, tool indices, fixture SHA-256 values and a pair
map through a possible JSONL conversion. This local check tests those joins
against [the published manifest](https://github.com/flying-coyote/sdw-lab-benchmarks/blob/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/export-atr727/manifest.json).
It leaves the [existing 1.8.0 comparison](../README.md) unchanged.

The 270 release IDs have 191 distinct fixture hashes. For example, five
AWS CloudTrail releases share a hash and index 0 refers to `lookup_events`
in all five. Keying rows on `(fixture_sha256, index)` would collapse 5,824
release observations to 4,420. Using `(release_id, index)` preserves all 5,824.
Keep the hash as a cross-check. Pair IDs also matter because the 260 rows
contain only 251 distinct directed release transitions across the two groups.

## Repeat the check

Use Python 3.12 and the data checkout at `ec0aa2ee966978bd03926f963214ea2d8651b7b7`
from the [replay instructions](../README.md#reproduce). Run here with
`data` pointing to its `mcp-manifest-drift-20` directory.

```sh
python3 check.py "$data/export-atr727/manifest.json" > local.json
diff -u manifest-check.json local.json
```

The recorded run used only the manifest. The program checks its exact digest,
reverses row order as a positive control and rejects nine synthetic mutations.
The loss of 1,404 release identities is a hypothetical deduplication control.
It does not describe a fault in an upstream export.

## Optional comparison with locally prepared metadata

```sh
python3 check.py "$data/export-atr727/manifest.json" rows.jsonl pairs.jsonl
```

Project the candidate metadata into one JSON object per line. This local
comparison format makes no assumption about a future upstream file layout.

- Tool rows have exactly `release_id` and `fixture_sha256` from the fixture,
  plus the original zero-based `index`, `tool` name and `label` from its labels.
- Pair rows copy the six original fields of each manifest pair, including
  `pair_id`, `arm`, `from`, `to`, `releases_spanned` and `label`.

The check compares metadata and counts only. It cannot verify the reconstructed
tool definitions, establish that a release is benign or validate compatibility
with any future importer. Use the existing replay to verify fixture bytes.
