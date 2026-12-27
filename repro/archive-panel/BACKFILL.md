# Historical coverage for the 72 members without a daily pair

27 December 2026 · [Roster](members.csv) · [Running the monitor](MONITOR.md) · [Study design](METHOD.md)

## Why 28 of 100

A publication and an observation have different clocks. Among the five signed files dated 23–27 December, 64 identities repeated their opening reading. Four supplied a newer reading only across a change of log. Four other identities use release archives on a different clock. The remaining 28 supplied 49 comparable daily intervals. Do not mark the other 72 unchanged. Retain the reason per member in research.coverage_v1.

## What prior records establish

The original 452 archived comparisons cover all 100 identities. Selecting the 72 by daily eligibility and replaying their historical tracks yields this subset. The counts in this table describe different projections. No pooled detection rate is inferred.

| Original track | Members | Pairs | Differences | At equal size | Affected members |
|---|---:|---:|---:|---:|---:|
| HISTOR selected profile | 45 | 174 | 90 | 52 | 35 |
| Archived feed | 2 | 30 | 6 | 6 | 2 |
| Saved pin versions | 16 | 16 | 13 | 3 | 13 |
| SDW Lab | 9 | 60 | 38 | 19 | 9 |
| Total | 72 | 280 | 147 | 80 | 59 |

The 16 saved pin comparisons include two changes of command. A stored pin can contain previously recorded definitions. Do not infer server-side removals from absence in a later pin. For the four release-only identities, the 30 original fixtures yield 22 adjacent same-protocol pairs after excluding four boundaries. Fourteen differ, five at equal size. The last comparable interval may end before the latest release.

## A stricter weekly archive test

For the 68 package routes, match both the registry identity and server ID in the [20 December HISTOR release](https://huggingface.co/datasets/alexar76/histor-mcp-tool-definitions/tree/05f201ac7d7667b2f6d3f5d721a5c5180226ceec). Sort every attempt before filtering. Require adjacent successful, complete, nonempty observations with increasing times and identical protocol and parsed launch profile. Of 1,294 neighboring attempts, exclude 273 failed pairs, 187 incomplete pairs, 18 protocol changes and 521 profile changes in that order. This leaves 295 pairs on 65 members. All 75 catalog differences join to source events on ID, both versions, both digests and the right observation time. Fifty-six changed with both size and name set preserved.

Eighty-four pairs already appear in the original HISTOR table. **211 further pairs contain 42 differences on 21 identities, including 31 differences at equal size.** These figures identify previously uncounted comparisons in the archived edition. They do not measure newly published events. Of 167 differences across intervening attempts, only 29 could be joined exactly. Track those intervals separately. Do not add any of these overlapping analyses to the original 452 or the daily 49.

Keep the one available matching-command pin pair for A015 and same-protocol releases for the four SDW-only members in separate columns. A043 and A094 had no qualifying adjacent observations in this archive. Report the intervening attempts and seek another source. An endpoint change across a gap does not identify all intermediate changes.

## Secondary evidence

- The [Lowdown snapshot](https://github.com/PetShopBros/lowdown-data/tree/e4099c6d66402b354341aab55c07143c3933b19f) supplied 65 consecutive daily files from 23 October through 26 December, with 78,857 rows. Among the 72, it has 535 records for 54 members. Forty have a reported count and 34 supply pairs under the same channel and runner. Of 279 pairs, 50 differ in size. Ten members have an eligible right reading later than their last HISTOR reading. The units are count differences only.
- An observation may feed both the declared and latest channels. Compare consecutive observations within each channel. An unknown count, unavailable version or changed runner breaks continuity. Deduplicate identical endpoint pairs across channels. The absence of a particular package from a published file is not a new reading. Missing days, revised file digests and ambiguous timestamps require review.
- Keep documentation evidence separate. A reference can describe more tools than a default client sees. Preserve reference and core projections together where both exist. On A094 a change in names from four to five in the [2.13.0 documentation](https://github.com/ihor-sokoliuk/mcp-searxng/blob/v2.13.0/docs/tools.md) agrees with an archive event and an independent count. The intermediate-record flag stays set.
- Record changes per field and tool. For one member, a recurring variable token in documentation text appeared alongside another edit in one of four adjacent changed pairs. Flag such variability for review. Keep the unmodified hashes and all other edits. No suppression or approval policy is changed.

## Prospective checks

Keep the previously fixed calendar ending 3 January. At the next weekly archive, recompute adjacency, exact event linkage and profile-specific counts on the original 72. Test the variable-text flag on other identities and report its overlaps before proposing any filtering. Report new observations, repeated records, unknown counts, and older supplemental evidence separately. The daily comparison and the independent assessment study keep their original eligibility rules.

Internal, AI-assisted archival analysis. Derived summaries credit A. Artamokhov, HISTOR, and PetShopBros, Lowdown Data, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Original track sources and limits](README.md). No live MCP calls, incident inference or external replication.
