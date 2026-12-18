# A bounded MCP feed-to-revalidation example for Intel dokimi #318

The idea to consume an external change feed is [napetrov's comment](https://github.com/intel/dokimi/issues/318#issuecomment-6554127463).
The updated issue explicitly leaves per-subject baseline scope open. Dokimi's
main at `5a8d4aa4d060b892f97630f772c05cb9c4342c26`
stores named run-ID pointers in `dokimi/dokimi/runs/baseline.py`; that is
not the same as a subject-specific freshness check. This example does not
exercise Dokimi's CLI or assert that its own baseline implementation is broken.

## Reproduce

Node 24.24.0, using the published RugSnare 1.8.0 package:

    npm ci --ignore-scripts --no-audit --fund=false
    node probe.mjs

`observations.json` is a projection (selected servers, selected tool names,
their public description and full recorded hash) of two **historical** feed
snapshots, [2026-12-05](https://github.com/Paraphern/rugsnare/blob/9994c3034fa00cd0b219b9afc2a49703736e8bd2/drift-feed/latest-snapshot.json)
and [2026-12-07](https://github.com/Paraphern/rugsnare/blob/f1496751560890b364c5bba4a31f9a8524c0076b/drift-feed/latest-snapshot.json).
The probe compares full stored hashes and uses the released `proseHash`
on the recorded descriptions. The input schemas are not present in the
feed snapshots: the probe does not recompute the full original tool hashes
or grade schema compatibility.

| Synthetic cached cell keyed to a real observed tool | Replay result |
| --- | --- |
| Context7 HTTP resolve-library-id | recheck |
| Context7 HTTP query-docs | recheck |
| server-memory@2.2.3 create_relations | same observed digest |

The two changed hosted tools both still have the literal version "hosted".
Thus a version-only trigger would miss these two recheck candidates.
The unrelated memory observation is unchanged. The control variants are
synthetic: unchanged input, list-order permutation, missing observation,
duplicate name, changed URL, and changed package version. The latter four
must be unknown rather than a positive match. Two additional synthetic
controls exercise the published `toolHash` for key order and description edits.

This is a minimal, offline revalidation-selector demonstration, NOT a
production consumer or integration PR. It assumes that the trusted
historical snapshot pair corresponds to the subject. A production cell
must also bind its own configuration, model, evaluator/review identity and
capability/credential scope, validate complete fresh observations, and refuse
cross-scope cache reuse. It needs a coverage/freshness policy independent
of the event timestamp: a quiet or missing public feed is not proof of
current stability. The feed covers only selected public surfaces, not private
or authenticated endpoints. The replay makes no network calls, issues no
model requests and dispatches no MCP tools. None of the three results is an
evaluation verdict, attack verdict, or claim about the current server state.
