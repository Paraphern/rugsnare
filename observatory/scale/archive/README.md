# How often does the tool count miss a catalog change?

27 December 2026 · [RugSnare daily panel](../README.md) · [Results](summary.json) · [Profile coverage](coverage.csv) · [Application areas](sectors.csv) · [Schema analysis](keywords.json)

In the new 900-profile panel, the most conservative comparison found **348 catalog changes in 2,854 intervals**. Of these, **242 (69.5%) kept the same number of tools**. A count-only monitor would miss every measured change for 132 of the 213 affected profiles. This is a retrospective convenience sample selected partly for a history of successful listings. It estimates neither the daily frequency in the ecosystem nor the frequency of harmful conduct.

## Coverage and evidence

[Check of both rosters](https://github.com/Paraphern/rugsnare/actions/runs/52100382457) · [Full archive replay](https://github.com/Paraphern/rugsnare/actions/runs/52100125115) · [Schema replay](https://github.com/Paraphern/rugsnare/actions/runs/52100877331) · [Direct observation](https://github.com/Paraphern/rugsnare/actions/runs/52098911942)

We froze [900 links](links.csv) by package registry, exact published name, transport and HISTOR ID. Forty-five package endpoints had more than one historical ID in the first registry file. We kept only the frozen ID. Both publications confirmed all 900 mappings. This is a check of the records, without testing a service or exercising a tool.

* The two editions have 13,888 attempts for these profiles. Of these 1,225 failed and 520 lacked a usable catalog digest. The remaining 12,143 link to 2,271 distinct complete catalogs containing 71,905 tool records across those catalogs. The 216 catalog digests present in both files agreed on every projected field. An additional 1,958 observations lacked the version and nine lacked launch metadata. We retained 10,176 observations eligible for pairing.
* Compare adjacent attempts for the same ID in one log. Both must succeed with a nonempty catalog, recorded version, identical complete launch JSON including image, runtime, supplied options and observer, and identical protocol. A failed or incomplete attempt in between disqualifies the pair. The verified time span for these pairs is 26 October to 20 December UTC, with a median interval of 100.57 hours. Release-oriented sampling and uneven intervals preclude treating the result as a daily rate.
* This gives 826 eligible profiles. Of the 74 outside the primary series, 37 have just one usable record, 10 cannot form a pair in the same log with matching setup, and 27 can only pair across intervening attempts. Retain them as unmeasured in this analysis.
* RugSnare recomputed name, description, input schema and declared output schema fingerprints with [the production projection](../../contract.mjs). Each of the 348 changed intervals matches one HISTOR change record on server, later observation time, both releases, both digests and all six change counts. That checks consistency of two tables from a common source. It does not provide an independent historical collector. The 1,396 indexed records include 31 with partial detail, 220 more lacking version evidence, one with an unusable endpoint observation, 109 spanning intervening attempts and 687 with a profile or protocol difference.
* The direct data and the retrospective study have separate clocks. We never fill a missing day in the daily series from an external archive.

## What changes

| Mutually exclusive primary outcomes | Intervals |
| --- | ---: |
| Different count | 106 |
| Equal count with both additions and removals | 2 |
| Same names, description alone | 52 |
| Same names, input alone | 53 |
| Same names, output alone | 6 |
| Same names, multiple fields | 129 |

For example, B189 went from 3.4.0 to 3.5.0 with 58 tools in both catalogs. Fourteen names disappeared and fourteen appeared. The data cannot establish a one-to-one rename. B506 retained 23 tools while 16 output schemas changed. Among 75,507 retained tool comparisons, 2,201 changed in one or more measured fields (2.91%). Added and removed names are counted separately. The interval-weighted change rate was 12.19%. Giving each eligible profile the same weight yields 9.67%. Keeping only the final eligible comparison would find 79 of the 213 affected profiles.

Supplementary metadata stays separate. Of 2,854 primary pairs, 2,228 recorded two nonempty extra digests, 619 recorded two empty values and seven had mixed presence. Among the 2,228 pairs, 101 changed extra digests with matching event evidence. Three of these kept all four catalog fields. The extra digest includes fields beyond annotations.

### Unchanged package version

There were 13 changed catalogs among 2,127 same-version comparisons. All retained the count. Among 727 comparisons with a new version, 335 changed catalogs and 392 retained the four measured fields.

The most concentrated pattern was found after examining the data. In the 18–20 December UTC window, 10 of 50 same-version PyPI comparisons changed. All ten lost only JSON Schema `title` annotations, spanning all 150 input schemas and 111 output schemas. Before the window the primary sample had two changes in 701 such PyPI comparisons. The corresponding npm counts were zero of 109 in the window and one of 1,267 before. The second observation fixes the window assignment, not the date of the underlying cause. These observations can share dependencies. They do not prove which dependency, build, or environment caused the pattern.

The [keyword replay](../shapes/classify.mjs) distinguishes schema positions from user properties and literal data. Of all 348 changes, 27 touched only schema documentation keywords. The 10 title-removal cases are part of these 27. Documentation can matter to an agent. The original fingerprints, reported drift and review policy remain intact. The direct 27 December catalogs matched the later four-field state in nine of the ten cases. Protocols differed from the archive and the tenth package also changed version.

## Sensitivity to the comparison rule

| Rule | Profiles | Pairs | Differences | Same count |
| --- | ---: | ---: | ---: | ---: |
| Primary | 826 | 2,854 | 348 | 242 |
| Also require current entry and launch options | 819 | 2,821 | 342 | 237 |
| Permit intervening unavailable attempts but no intervening usable record | 827 | 2,901 | 360 | 249 |
| Match within each setup even across other setups, same log | 853 | 5,561 | 1,129 | 745 |
| Adjacent attempts, let observer and image vary while retaining image tag | 857 | 8,300 | 993 | 695 |

The rows overlap. Within-setup comparisons recover coverage but can bridge several earlier changes. Only 494 of the 1,129 broader differences have an exact change record for those endpoints. In the broader PyPI window, 23 of 26 same-version differences involved title removal alone. Report the two designs separately.

## Check against the independent direct panel

For each profile take the latest usable archive row with a matching offline entry point and arguments. For six it precedes another usable row with different options. Compare the same four fields to 27 December. The comparison found 718 identical catalogs and 182 differences. A changed package version accounts for 134 of the 182 comparisons in the descriptive split. Of 703 comparisons with an unchanged version, 37 of 164 with different protocols and 11 of 539 with identical protocols differed. These are inter-source differences. Other launch conditions and dependency resolutions can still differ. The 11 are a follow-up set, excluded from the 348.

A separate [daily baseline series](https://histor.modelmarket.dev/datasets/baseline/) from 23–27 December provided 4,496 exact matches, representing 1,134 distinct timed readings and 3,362 republications. Four records for B570 were excluded after an identity change. Of 234 intervals with new measurements, 113 crossed the log change. The remaining 121 comparisons for 79 profiles yielded 66 digest differences, including 54 at the same size. This series lacks the complete version and launch evidence. Never add these counts to the primary series.

## Use in future reports

The [daily expansion study](../research.mjs) retains denominators for adjacent dates, comparable observations across gaps, restart-linked comparisons and retained tools. It flags joint same-version and same-count changes by registry for review. An additional [schema diagnostic](../titles.mjs) removes only string titles in known schema positions for a second digest. It does not remove a property named title, a literal object member or an extension value. Missing prior projections remain unmeasured. The check needs two accepted adjacent observations carrying the new digest. No retrospective hashes are inserted into the direct series.

## Reproduction

The source is A. Artamokhov, HISTOR [20 December](https://huggingface.co/datasets/alexar76/histor-mcp-tool-definitions/tree/05f201ac7d7667b2f6d3f5d721a5c5180226ceec) and [21 December](https://huggingface.co/datasets/alexar76/histor-mcp-tool-definitions/tree/1b7f6e4e46f1df2c138c4bc4059440ac80d79561) 2026, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The study selects records, transforms tool definitions into field hashes and aggregates comparisons. [Source pins](sources.json) give the file lengths, row counts, revisions and SHA-256 values. The checks verify archive bytes against these manifests. No claim of independent signature validation is made.

From the repository root with Python 3.11+ and Node 24, use the normalized evidence bundle for an offline repeat. Set DATA to its extracted root. Check its checksum inventory first.

```sh
ROOT=observatory/scale/archive
python3 -B "$ROOT/measure.py" "$DATA/facts" replay
python3 -B "$ROOT/keywords.py" replay "$DATA/facts/shapes.json"
cmp "$ROOT/summary.json" replay/summary.json
cmp "$ROOT/keywords.json" replay/keywords.json
python3 -B -m unittest discover -s "$ROOT"
node --test observatory/scale/*.test.mjs observatory/scale/shapes/*.test.mjs
```

For a raw reproduction place the public gzip files in `raw/2026-12-20/` and `raw/2026-12-21/` under their published names. Use `observe.py raw facts` for the two server, observation and change files. With the same working directory run `extract.py 20 raw` then `project.mjs 20`, repeat with 21 and place the two archive JSONL results in facts. Copy the ordered six membership segments as one JSON array to facts/roster.json and the verified direct-900 artifact's latest.json to facts/direct.json. Run measure.py, then `keywords.py replay --prepare observatory/scale/shapes` and the classification script with the selected 20 December JSONL file still present. The output shapes.json is the input to the keyword summary. The selected raw JSONL files contain untrusted text. Treat them as data and discard them after the replay.
