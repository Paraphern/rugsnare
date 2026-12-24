# Which requests reached the receiver?

On 19 December 2026 [RugSnare 1.9.0-rc.1](sources.sha256) stopped all 3,395 generated calls to changed tools in each of three configurations. **No additional request reached the mock** when argument review was enabled. Each run also delivered 92 of 92 unchanged controls. This comparison checks the boundary between the argument classifier and actual stdio dispatch.

## Recorded outcomes

[Aggregate counters](receiver.json) cover the same inputs replayed three times. Each combination of release pair and argument mode uses a fresh proxy session. All modes enforced the signed tool contract with strict presentation checks and fail-closed configuration. The setting in the first column controls argument review only.

| Argument mode | Signed pairs | Catalog requests | Changed calls submitted | Received by mock | Unchanged controls received |
| --- | ---: | ---: | ---: | ---: | ---: |
| `off` | 92 | 184 | 3,395 | 0 | 92 |
| `shadow` | 92 | 184 | 3,395 | 0 | 92 |
| `verified-read` | 92 | 184 | 3,395 | 0 | 92 |

The per-mode totals include 1,125 inputs accepted by both schemas, 230 accepted only by the earlier schema, **207 accepted only by the newer schema** and **1,833 unknown**. None were rejected by both. All 3,395 shadow decisions matched the offline labels from the same classifier. Schema agreement alone never lifted a changed contract's quarantine. Each blocked request returned a correlated `contract-changed` error.

## How the check works

The [runner](receiver.mjs) verifies the frozen manifest and all 270 capture hashes. It applies the [package split and input generation](README.md#package-separated-field-comparison) to the same 11 evaluation packages. Four repeated directed pairs were removed. All 92 distinct pairs ran. Both catalogs had unique tool names and fit in a single complete page. The largest list included 41 tools with the control, below the 10,000-tool argument review limit. The runner fails on incomplete, duplicate-name or oversized lists.

Each session signs an isolated baseline with fresh local keys, loads it through the stdio proxy, requests both full lists in order and checks that every changed input schema disappears from the advertised list. The scripted client still submits generated calls by name. An inert receiver attached to the proxy's upstream stream counts requests independently and returns a constant. The runner checks the control's ID, arguments and response, rejects any extra call or list, and verifies that the signed pin file stayed byte-identical. It removes the temporary operator directory after each session.

With no operator reviews, all 92 `verified-read` startup attempts refused to start. To exercise dispatch in this mode, the runner signed a single exception for a possible future expansion of the synthetic constant-returning control. Both catalogs kept its original definition. **No captured tool received an exception.** None of the 194 schema-only changes matched the structural screen for widening exactly one top-level string enum with everything else unchanged. The separate [synthetic regression](../argument-review/README.md) exercises the positive exception path.

The 404 same-name input changes include 47 with no generated arguments and 161 with no known two-sided decision, including those 47. For changes with no probes the runner checked listing visibility only. Captures contain metadata. The test did not install or invoke the captured packages, establish their behavior, exercise network transports or measure user harm.

## Reproduce locally

From the checkout root with Node.js 24.24.0, use the local `fixture` directory prepared in the [field comparison](README.md#package-separated-field-comparison). Two fresh runs produced identical aggregate JSON.

```sh
sha256sum --check --quiet repro/validation-19/sources.sha256
node repro/validation-19/receiver.mjs "$fixture" | diff -u repro/validation-19/receiver.json -
```
