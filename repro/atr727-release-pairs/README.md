# Same release pairs, different tools

**18 December 2026 · RugSnare 1.8.0 · Offline replication for [ATR #727](https://github.com/Agent-Threat-Rule/agent-threat-rules/issues/727#issuecomment-7841584131)**

Which tool would you ask someone to review? RugSnare and flying-coyote’s published S1 rule agreed on **all 260 release comparisons** about whether anything changed. Yet they produced different review lists in seven comparisons. Even when both found a change, its impact on a client could still be unclear.

![The checks agreed on 168 changed and 92 quiet rows. They shared 2,690 tool findings, with 34 only in RugSnare and 23 only in S1.](comparison.svg)

[Per-pair counts](pairs.csv) · [Per-tool differences](changes.jsonl) · [Summary](summary.json) · [Replay](replay.mjs) · [Checksums](SHA256SUMS)

## How often did a listing change?

For every row we pinned the earlier listing in memory, then compared the later listing using the released [snapshot comparator](https://github.com/Paraphern/rugsnare/blob/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0/product/src/pins.js#L816-L925). A row counts once if any tool was added, removed or changed. The previous listing is a comparison baseline. We did not approve these tools for use.

| Manifest group | Rows | Any change | Same-name DRIFT | At least one BREAKING grade | Published S1 | Published S3/S4/S5 union |
|---|---:|---:|---:|---:|---:|---:|
| consecutive | 116 | 48 (41.4%) | 40 | 11 | 48 | 16 |
| spanned | 144 | 120 (83.3%) | 107 | 63 | 120 | 66 |
| Both as published | 260 | 168 (64.6%) | 147 | 74 | 168 | 82 |
| Distinct directed pairs | 251 | 164 (65.3%) | 145 | 74 | 164 | 81 |

The original groups overlap. Nine identical directed release pairs appear once in each group. Four of those nine changed. The group names describe the sampling design. One `consecutive` row spans two releases and 12 `spanned` rows have a gap of one. Grouping the **distinct** pairs by the recorded `releases_spanned` instead gives **48/118** at one step and **116/133** at larger gaps.

We joined the published [consecutive](https://github.com/flying-coyote/sdw-lab-benchmarks/blob/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/results/arm-consecutive/per-transition.json) and [spanned](https://github.com/flying-coyote/sdw-lab-benchmarks/blob/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/results/arm-spanned/per-transition.json) results by arm and transition. S1 tracks any manifest drift. The narrower composite targets hidden instructions, description rewrites or schema widening. We used the author's saved rule results. We did not rerun their detector, ATR or Cisco.

**Interpretation.** These counts describe the volume of differences a strict comparison would surface in this dataset. The author labels published releases benign by assumption. There are no malicious controls here. A change alone provides no poisoning verdict, and these counts cannot establish attack recall, false-positive rates, client failures or how often a proxy blocks a request. The rows share releases and servers.

## Where the tool lists differ

A tool comparison is one name in the union of two listings in one manifest row. Across 6,172 comparisons, there were **1,618 DRIFT**, **728 NEW**, **378 REMOVED** and **3,448 UNCHANGED**. Of the 168 changed rows, 71 had only changes to existing names, 21 only added or removed names and 76 had both. We did not infer renames.

| Comparisons flagged on just one side | Count | What differed |
|---|---:|---|
| RugSnare only | 34 | Only icons changed for 14 tools in mcp-everything 2.0.1 → 2.4.1 and 20 in github-mcp-server v0.23.0 → v0.30.2. The snapshot comparator returned COSMETIC for each. |
| S1 only | 23 | Raw annotations changed in five transitions. RugSnare saw the same effective hints and annotation title for each name. Eight also changed execution metadata and one changed _meta. |

For example, Azure DevOps `pipelines_artifact` gained explicit default values for four hints. Its effective values stayed the same. In the opposite direction, `echo` in mcp-everything gained an icon while its description and schemas stayed put.

Of the 92 rows with no RugSnare findings, two still had raw tool-object changes. Context7 4.9.10 → 4.9.11 changed `_meta` and NetBox 1.3.0 → 1.3.1 changed a top-level `title`. The latter is separate from `annotations.title`.

## What a single hash misses

Of the 1,618 same-name changes, 1,453 changed [toolHash](https://github.com/Paraphern/rugsnare/blob/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0/product/src/hash.js#L45-L56). That hash covers name, description, input schema and icons. Separate checks supplied **165 more tool findings** with an unchanged hash. Effective annotations accounted for 102 and the output schema for 63. At the release level this added only two rows beyond comparing hashes and names, since other changes often occurred in the same update.

In [sequentialthinking 2026.8.31](https://github.com/flying-coyote/sdw-lab-benchmarks/blob/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/export-atr727/fixtures/mcp-sequential-thinking/2026.8.31.json) → [1.0.0](https://github.com/flying-coyote/sdw-lab-benchmarks/blob/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/export-atr727/fixtures/mcp-sequential-thinking/1.0.0.json), both `readOnlyHint` and `idempotentHint` changed from true to false. The tool hash kept its `2e0d911dfef8` prefix. RugSnare returned ANNOTATION. The hints describe what the server claims. We did not observe its implementation.

## When BREAKING overstates the evidence

RugSnare 1.8.0 conservatively grades a change between two declared output schemas as BREAKING. In the consecutive group, **48 of 90 BREAKING tool grades** came from just two Firecrawl transitions where the sole difference was a rewrite of nullable output types. We found 21 on 3.42.0 → 3.43.0 and 27 on 3.43.1 → 3.44.0, covering 30 distinct tool names. Both transitions also had other differences.

For example, the `id` property of `firecrawl_map` accepts a string or null. Here is the relevant part of each declaration.

| [3.42.0](https://github.com/flying-coyote/sdw-lab-benchmarks/blob/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/export-atr727/fixtures/firecrawl/3.42.0.json#L548-L554) | [3.43.0](https://github.com/flying-coyote/sdw-lab-benchmarks/blob/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/export-atr727/fixtures/firecrawl/3.43.0.json#L608-L618) |
|---|---|
| `{"type":["string","null"]}` | `{"anyOf":[{"type":"string"},{"type":"null"}]}` |

**Post hoc check.** We kept every original grade. Separately, we selected output-only changes where replacing two bare type branches with an ordered type array made the entire output schema equal. The check descends through properties, items and schema combinators, leaving descriptions, defaults and examples alone. The [48 matches](nullable-only.json) have no JSON references. An [independent Python check](check_nullable.py) located 405 rewritten type constraints and tested 13 values per location with a Draft 7 validator. The two forms agreed on [all 5,265 comparisons](probes.json), accepting 1,335 and rejecting 3,930 on both sides.

This is a finite test of type fragments. We did not test a client, generator or model. A useful review improvement would keep the integrity event visible and distinguish this narrow rewrite from a demonstrated loss of accepted values. No runtime policy or grade was changed.

## Reproduce

The source is [RugSnare v1.8.0](https://github.com/Paraphern/rugsnare/tree/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0/product). The data comes from [flying-coyote's published export](https://github.com/flying-coyote/sdw-lab-benchmarks/tree/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/export-atr727). The replay reads static JSON. It never installs or starts the captured servers, calls an MCP tool or runs code from the dataset. Upstream retains the fixture sources and [licensing notes](https://github.com/flying-coyote/sdw-lab-benchmarks/tree/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20#sources-and-licenses-of-the-fixtures).

Run from this directory in a checkout of the report commit. Use a fresh temporary directory. Node.js v24.24.0 was used for the replay. The standard library suffices.

```sh
work=$(mktemp -d)
git clone --no-checkout https://github.com/flying-coyote/sdw-lab-benchmarks.git "$work/data"
git -C "$work/data" checkout --detach ec0aa2ee966978bd03926f963214ea2d8651b7b7
data="$work/data/mcp-manifest-drift-20"
node replay.mjs "$data" "$work/out"
for f in pairs.csv changes.jsonl summary.json nullable-only.json
do
  cmp "$f" "$work/out/$f" || exit 1
done
```

The runner verifies SHA-256 for the loaded source files, package metadata, manifest, both comparison tables and all 270 captures. It checks all 5,824 label positions and rejects duplicate tool names. It compares `compareToolSnapshot` against `compareTools` for every pair. Separate controls include 270 self-comparisons, 270 recursive key reversals with array order held fixed and four single-field edits. All controls passed.

For the optional fragment probes, we used Python 3.12.16 and `jsonschema==4.26.0` in a separate environment.

```sh
python3 check_nullable.py "$data" "$work/out" > "$work/out/probes.json"
cmp probes.json "$work/out/probes.json"
```

**Reading the files.** Each [CSV](pairs.csv) row corresponds to one upstream pair. `repeat_of` identifies repeated directed transitions. Grade and status columns count tools. `S1` and `composite` count names flagged by those upstream rules. In [changes.jsonl](changes.jsonl) each row contains tuples ordered as `[name, status, grade, rawChangedKeys, S1, composite, toolHashChanged]`. Unchanged names with equal raw definitions and no rule matches are omitted. For additions and removals, changed keys and same-name hash comparisons are inapplicable and stored as an empty list and zero. The [summary](summary.json) reports the counts for all seven grades, including zero for MIRRORED.

Prepared for Paraphern, the maintainer of RugSnare. This is a project-run comparison using independent upstream data.
