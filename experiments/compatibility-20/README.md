# MCP compatibility report · 2026-12-15

RugSnare response monitor pilot [8f9fe2b](https://github.com/Paraphern/rugsnare/tree/8f9fe2bf2153270ff748dacee59f128cb3e5554c). [Machine-readable results](results.json) · [40 source snapshots](../../audits/drift-watch/pins) · [Selected pairs](pairs.json)

[Follow-up: all 23 unknowns revisited](UPDATE.md). The numbers below are the original baseline. Reproduce this baseline at commit 5474327a96a590e25b6edb06edba66b6fac12b49.

## Archived input compatibility

20 distinct third-party server packages, two selected historical snapshots each. A convenience sample of available inventories. Versions are explicit comparison endpoints, not necessarily consecutive, chronological or current. Inventory differences can reflect configuration or discovery context. The archived records lack output schemas. No archived package code was executed for this comparison.

RugSnare generated 2,516 synthetic requests from 308 of 318 base tools. All passed the original schemas in both RugSnare and Python jsonschema. Ten tools had no generated witness. Candidate snapshots contain 424 tools. 142 same-name inputs changed schema hash and 27 base names were absent.

- 1,750 accepted, 512 rejected, 231 missing by tool name and 23 unresolved.
- Among 2,262 resolved same-name checks, zero disagreements with Python jsonschema (0 false rejections in 1,750 reference-valid cases and 0 false acceptances in 512 reference-invalid cases). The reference judged 3 of the 23 unresolved cases valid and 20 invalid. Missing names were checked by membership separately.
- Currents accounts for 427 of 512 rejections. Every one violates minLength on an empty string. Multiple examples can hit the same constraint. These counts do not estimate bugs, affected users or production failure rates. Generated samples favor the supported subset. Schema validation cannot establish runtime behavior.

| Package alias | Pair | Tools | Changed input | Accepted | Rejected | Missing name | Unknown |
|---|---|---:|---:|---:|---:|---:|---:|
| netlify | 1.6.0 → 1.22.1 | 3 → 9 | 0 | 0 | 0 | 42 | 0 |
| hostinger | 2.4.0 → 6.3.0 | 3 → 3 | 0 | 12 | 0 | 0 | 0 |
| context7 | 4.0.4 → 4.9.1 | 2 → 2 | 1 | 6 | 0 | 0 | 0 |
| everything | 0.1.0 → 2026.8.31 | 5 → 13 | 1 | 2 | 0 | 13 | 0 |
| dsr | 0.2.0 → 2.4.0 | 12 → 14 | 8 | 10 | 45 | 39 | 0 |
| filesystem | 0.2.0 → 2026.8.31 | 9 → 14 | 9 | 1 | 8 | 0 | 0 |
| browserbase | 2.0.0 → 2.4.3 | 14 → 9 | 3 | 16 | 2 | 23 | 0 |
| apify | 0.16.0 → 0.21.4 | 10 → 13 | 5 | 108 | 2 | 0 | 0 |
| notion | 2.4.1 → 2.6.1 | 24 → 24 | 0 | 130 | 0 | 0 | 0 |
| heroku | 1.2.5 → 1.2.15 | 33 → 33 | 33 | 187 | 0 | 0 | 2 |
| sentry | 0.38.0 → 0.51.0 | 9 → 76 | 6 | 95 | 1 | 34 | 0 |
| shopify | 1.14.4 → 1.19.1 | 5 → 5 | 2 | 47 | 0 | 54 | 0 |
| mongodb | 2.1.2 → 3.4.0 | 20 → 18 | 18 | 83 | 7 | 3 | 0 |
| hubspot | 0.2.0 → 0.4.0 | 19 → 21 | 1 | 229 | 0 | 7 | 0 |
| supabase | 0.8.3 → 0.16.1 | 29 → 37 | 4 | 102 | 0 | 0 | 0 |
| iterable | 1.0.0 → 1.9.1 | 26 → 31 | 5 | 137 | 10 | 0 | 3 |
| transcend | 2.1.2 → 2.3.0 | 16 → 16 | 3 | 167 | 8 | 0 | 0 |
| currents | 2.3.3 → 2.8.0 | 38 → 44 | 34 | 105 | 427 | 16 | 18 |
| sap-fiori | 1.13.0 → 1.18.1 | 9 → 9 | 4 | 20 | 0 | 0 | 0 |
| chrome-devtools | 1.12.0 → 1.14.0 | 32 → 33 | 5 | 293 | 2 | 0 | 0 |

## Local responses and timing

Two local npm packages on stdio, both pinned at 2026.8.31. Filesystem listed 14 tools with output schemas. Three calls listed a temporary directory, read a synthetic text file and listed allowed directories. Everything listed 13 tools, one with an output schema. Three calls queried its simulated weather tool. Six responses across four distinct tools matched the listed schemas. These local runs use no external service accounts. They are separate from the archived inputs. No endorsement or independent installation is implied.

Node 24.24.0, shared Linux runner. Times below are microseconds per request and response. Replay uses successful captured results through the stdio proxy over in-memory streams including local logging, excluding actual server and network time. Each process alternates off/on order for 30 pairs of 240 exchanges after six warm-up pairs. Median and p95 refer to batch means. Paired delta is computed before taking percentiles. The monitor-only column uses 30 batches of 6,000 with five warm-ups. No HTTP timing claim. Shared runner variability is substantial, especially in the tail.

| Run | Monitor only median | Proxy off median | Proxy on median | Paired delta median | Paired delta p95 |
|---|---:|---:|---:|---:|---:|
| 1 | 6.25 | 56.96 | 77.75 | 23.04 | 449.02 |
| 2 | 5.13 | 51.77 | 74.17 | 16.18 | 98.20 |
| 3 | 5.32 | 62.87 | 95.01 | 26.22 | 198.83 |

## Reproduce from checkout root

Use an isolated Python environment and Node 24. The offline test reads the bundled snapshots. Python uses the declared dialect or the validator default, with no format checker or network reference resolution.

    python -m pip install jsonschema==4.26.0
    root="$PWD"
    cd experiments/compatibility-20
    node bench.mjs > samples.jsonl
    python verify.py < samples.jsonl > reproduced.json
    diff -u results.json reproduced.json

Optional local server run in a disposable directory. This step installs and executes third-party packages. Use an isolated environment without credentials. Timing depends on hardware and transitive dependencies.

    work=$(mktemp -d)
    cp local.mjs "$work/"
    cd "$work"
    npm install --ignore-scripts --no-audit --no-fund @modelcontextprotocol/sdk@1.32.2 @modelcontextprotocol/server-filesystem@2026.8.31 @modelcontextprotocol/server-everything@2026.8.31
    node local.mjs "$root"
