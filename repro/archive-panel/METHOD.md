# Which changes can the observation history support?

27 December 2026 · [Protocol and sources](MONITOR.md) · [Roster](members.csv) · [Research roadmap](../../docs/research/benchmark-roadmap.md)

## Two clocks, two questions

An archive publication can reveal a change whose first observation was weeks earlier. Record the publication clock and the two underlying observation times. Use UTC throughout. The five HISTOR files from 23 to 27 December span 23 December 13:07:31 through 27 December 04:40:15. Descriptive results from this window are below.

| Question | Comparable intervals | Members observed | Differences | Members with differences | Of the differences, equal size |
|---|---:|---:|---:|---:|---:|
| Detected after the opening file | 49 | 28 | 23 | 18 | 16 |
| Earlier reading precedes the opening publication | 28 | 28 | 17 | 17 | 10 |
| Both readings inside the window | 21 | 10 | 6 | 3 | 6 |

The last two rows partition intervals. They can share members. Count a difference once between successive distinct readings within a segment. Preserve transitions outside the narrow window as evidence of detection. Neither row dates a release. A changed digest does not identify a field or establish the effect on a call.

## Rules for repeated use

- Record all 100 routes. The daily denominator starts at 96, including 29 existing and 67 added members. Four other added members follow archived releases. Compare their versions separately from the publication clock. Unknown, older or incomplete rows cannot contribute to current freshness. At the final publication 16 readings were at most 24 hours old and 73 at most seven days old.
- Store the outcome for each member per publication. Report coverage before change rates. Only 28 daily members across 12 of 17 sectors supplied an eligible interval. Of the 68 without one, none can be classified as stable on this basis.
- Calculate the proportion of changed intervals and the mean of per-member proportions, giving each eligible member one vote. Here they are 46.94% and 60.12%. The 18 members with only one interval contributed 14 changes. The other ten contributed nine across 31 intervals. No population inference follows from either weighting.
- Compare each reading with the previous reading and separately with the segment origin. Exclude provider log or dependency transitions and restart the origin at the new reading. Here 26 values differed from the origin. Three persisted without a fresh change. Zero changed readings returned to the origin.
- Mark every bridged gap until the next reading, even if a repeated timestamp intervenes. Show estimates excluding these intervals. A later edition containing an older-than-expected fresh timestamp is flagged. For the trailing report use publications from the last 168 hours, measured back from the latest publication. Include right-hand publication times strictly after the cutoff, limited by the start of available history. Count missing calendar dates after the starting date. Leave rates undefined when their denominators are zero.
- Compare source counter increments to the binary change indicator where the counter exists on both sides within a segment. Flag discrepancies for replay, including counter changes at a repeated timestamp. A counter cannot reconstruct an intermediate definition. Distinguish missing annotation data from recorded absence. Here 38 pairs support annotation comparisons, five differ. Eleven lack data, including six with a catalog difference.
- Among the 23 differences, 16 retained the count. Omitting one eligible member at a time gives 65.00–72.73% at equal size. This is a sensitivity range. Never use a matching size as evidence of catalog equality.

## What gets lost

An internal SQLite calculation rejoined adjacent retained publications for every subset of 24, 25 and 26 December while keeping the first and last files. All eight schedules recovered the same 18 affected identities. Counting those identities alone could hide five missing differences.

| Retained December dates | Pairs | Differences | Equal size | Counter jumps |
|---|---:|---:|---:|---:|
| 23, 24, 25, 26, 27 | 49 | 23 | 16 | 0 |
| 23, 25, 26, 27 | 43 | 22 | 15 | 1 |
| 23, 24, 26, 27 | 43 | 22 | 15 | 1 |
| 23, 24, 25, 27 | 43 | 21 | 14 | 2 |
| 23, 26, 27 | 36 | 21 | 14 | 2 |
| 23, 25, 27 | 37 | 20 | 13 | 3 |
| 23, 24, 27 | 35 | 19 | 12 | 3 |
| 23, 27 | 28 | 18 | 11 | 3 |

A different sensitivity check retaining only the most recent comparable pair per identity recovered 17 affected members. The final two publications alone produced eight differences in 14 pairs.

## Compare the same objects

The following two internal controls address measurement scope. Neither contributes observations to the 49 intervals above.

1. Revisit the ten SDW packages from the initial study within the larger 33-package source archive. Compare adjacent releases of the same protocol using exact tool names, descriptions, input and output schemas. In the ten packages, 23 of 45 equal-size intervals changed. Nineteen retained all names. Four had balanced additions and removals. Dropping output schemas still identified all 23 differences at catalog level but obscured 54 of 180 edits on tools matched by name. All 54 came from two intervals of one package. In all 33 packages, adding annotations raised the number of differences from 126 to 128 out of 210. Always report both the projection and unit. The daily files cannot resolve individual edits.
2. Vary six binary properties on one of two synthetic tools, including an icon, an annotation and an output schema. In the 64 × 64 ordered comparison matrix the RC4 name and toolHash view and a four-field projection each reported 3,840 differences. Only 3,712 were shared. There were 128 exclusive to each projection. This experiment measures agreement on constructed inputs. The pure comparison of opaque archive keys in confirm.mjs tests a separate question.

## Follow-up fixed before the next publication

Use the 27 December file as the opening publication for 28 December through 3 January inclusive. Keep identities, segments and comparison rules fixed. For the matched endpoint comparison require presence on both dates, at least one fresh step and no intervening segment break. Withhold the matched result until all eight files are available. Report available publications and gaps first. Recompute the table above for the full and fully enclosed intervals. Compare all available adjacent steps with the endpoints, report counter flags, equal-size shares and both weightings. Repeat after excluding each member and intervals spanning a gap. If a day is missing, publish only a partial-window result and rerun after backfill. Do not silently substitute the trailing 168-hour summary for the fixed calendar window. No alerts, automatic approvals or release policy changes follow from these exploratory rates.

Implementation in [study.py](study.py) and [tests](test_study.py). Source acknowledgements and pinned replay instructions in [MONITOR.md](MONITOR.md). Derived counts, internal checks and AI-assisted analysis.
