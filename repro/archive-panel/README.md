# Which changes would a tool count miss?

27 December 2026 · [Research roadmap](../../docs/research/benchmark-roadmap.md) · [RugSnare](https://github.com/Paraphern/rugsnare) 1.9.0-rc.4 · AI-assisted exploratory comparison

In this archived panel, tool counts stayed constant in **136 of 218 intervals with a catalog change**. Full-history checks found a change for 83 of 100 members. Restricting the same panel to the last comparable interval per member found 52. This difference is sensitive to observation frequency, release windows, fields and source coverage. The results describe these records only.

[Repeated observations](MONITOR.md) now follow the same 100 identities. The daily series and the original historical study have separate denominators.

## Panel

[Members](members.csv) represent 100 MCP packages or hosted deployments in 17 broad application areas. The roster is for offline archival comparison. It contains no endpoint instructions, runs no installations and does not change the live feed. A hosted deployment and a package have different histories.

- The [previous corpus](../../tools/drift-watch-corpus.json) contains 28 MCP entries and two Skills. The [saved feed](../../drift-feed/servers.json) has six members, two already covered. Three of the resulting 32 MCP entries lack an eligible pair in the available records. For trading-mcp the pair was absent. For Figma and Firebase the two stored versions inside each pair were the same. Keep all three in the original records. An alternate verified UI5 comparison uses 0.3.2 and 0.3.3.
- Retain 29 existing members. Add the highest 71 star counts among 185 screened repository candidates with archival data. Select one additional package per repository. Eligibility and sources limit the ranking. The shortlist used a public catalog, GitHub MCP-related search results and archived release studies. Counts are GitHub repository stars checked on 27 December 2026. A repository may host many products. A blank is an unassigned mapping and has no numerical value. Categories are editorial. Popularity played no role in grading changes.
- This is a convenience panel with known outcomes. Exclude these identities and related families from the prospective diagnostic evaluation. No external reproduction, malicious behavior, incident rate, approval failure or execution result follows from a change.

## Comparison units

| Track | Members | Intervals | Changed | Changed with same count | Members with a change |
|---|---:|---:|---:|---:|---:|
| Saved feed | 6 | 84 | 19 | 17 | 5 |
| Saved pins | 23 | 23 | 20 | 6 | 20 |
| SDW Lab | 10 | 68 | 46 | 23 | 10 |
| HISTOR | 61 | 277 | 133 | 90 | 48 |

- **Feed.** Compare adjacent saved states under the same tool-hash rule. Exclude 12 boundary intervals. A version notification alone is outside the outcome.
- **Pins.** Compare version-checked [stored records](../../audits/drift-watch/pins) under the same product build. Three selected entries have different recorded commands. Omitting these three removes three changed intervals, all with different counts. A saved pin can retain earlier data. Resource, prompt and identity findings are separate.
- **SDW.** Compare archived tool definitions under one RC4 policy. Keep neighboring records with the same protocol version. The ten selected members are a subset of a previously examined 33-package control series.
- **HISTOR.** Compare one primary tool-set digest per observation, covering name, description, input schema and declared output schema. Select one parsed launch configuration and protocol per ID by maximum distinct nonempty observed versions, breaking ties by profile digest then protocol. Require successful observations with nonempty catalogs and order by observation time. No raw-catalog replay is claimed for this track. A separate local adapter checked digest equality with the RC4 feed comparison function at catalog granularity.

## What to preserve next time

Of 142 HISTOR intervals with no other archived observation in between, 52 changed and all 52 had an exact matching change record. Another 135 intervals spanned excluded observations. Of 81 changed intervals there, only nine had exact matches. The groups also differ in duration. Retain intermediate attempts and distinguish an endpoint difference from an attributable event. Require the same server ID, both version labels, both digests and the right observation time for event attribution. Absence of a record is inconclusive.

A separate cross-source control found the same binary result for all 23 comparable archived transitions. Both endpoint values matched in only 16. Compare the same set of fields and record exact endpoint agreement separately. Keep the next snapshot distinct from the original baseline. Do not silently roll forward an incomplete series.

## Check the register

Run `python3 -B repro/archive-panel/check.py` from the repository root with Python 3.12. This validates the roster and [aggregate table](counts.csv). It does not retrieve the source archives. Given the coordinator's local CSV, append its path to recompute the totals. Columns are `id,step,changed,same_count`. Step is one-based and contiguous within each member after eligibility filtering. The two indicators must be 0 or 1. The script rejects missing members, duplicate steps and unknown outcomes. Server counts, interval counts and changed tool counts have distinct denominators.

Source credits include [RugSnare's project archive](https://github.com/Paraphern/rugsnare/tree/cca4bdf720b89be61bb514c4223e2f55cdd6b3b9), [SDW Lab by flying-coyote](https://github.com/flying-coyote/sdw-lab-benchmarks/tree/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/export-atr727), [A. Artamokhov, HISTOR snapshot 2026-12-20](https://huggingface.co/datasets/alexar76/histor-mcp-tool-definitions/blob/05f201ac7d7667b2f6d3f5d721a5c5180226ceec/README.md) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) compilation, grouped counts and intervals), and [Agentalog](https://agentalog.com/catalog/mcp/) via the [20 November catalog](https://huggingface.co/datasets/wrpbr/mcp-servers/blob/8a80f96a08f224db0ed5e30ed689eefdb158ea13/README.md) ([ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)) for candidate discovery. GitHub public repository metadata supplied the star counts. No third-party definitions are bundled.
