# Repeated observations of the 100-member panel

27 December 2026 · [Roster](members.csv) · [Initial study](README.md) · [Research roadmap](../../docs/research/benchmark-roadmap.md)

This monitor reads published material locally. An external scheduled task supplies the files and retains the private state. This code has no network client and runs no third-party server code. The existing six-member product feed continues on its own schedule. Its installation list is not an input here. Do not combine counts from the two jobs.

## Measurement protocol

1. Keep all 100 IDs in every run. Bind the fixed roster to [routes.csv](routes.csv) by ID. An archive match requires both the provider ID and the SHA-256 of the UTF-8 registry key. Only PyPI names are case and punctuation folded. The two hosted identities are distinct from any similarly named package. Require explicit review before changing a route.
2. For 96 members use the daily [HISTOR baseline/v1](https://histor.modelmarket.dev/datasets/baseline/) files. Only read fixed [dated publications](https://histor.modelmarket.dev/datasets/baseline/days/). Verify the pinned issuer signatures on the header and signed tree head, body length, row count and SHA-256. The first run pinned the key observed in the dated files. These checks do not prove log inclusion or establish that a server was observed correctly. Halt on a new key, digest method, duplicate match, corrupt file or conflicting revision. Do not automatically trust a new key.
3. Identify distinct observations by member and lastObserved. A fresh publication may repeat a previous observation. A missing row, delay or unchanged publication is not a fresh unchanged catalog. Preserve the first and most recent valid values and mark intermediate gaps. A switch of provider log or dependency pins begins a separate segment. Retain the old initial value. Compare within each segment against both the preceding value and the segment origin. Dates are UTC.
4. A changed digest means a different recorded catalog under the source rule. HISTOR covers name, description, input schema and output schema. Track annotations separately. An absent annotationsDigest gives no comparison, a recorded null means no annotations. These files omit details needed to infer the particular field edited, version causality or runtime effects. A transition in the archive does not establish a product failure, an incident or a need to change approvals.
5. For A034, A061, A075 and A090 use the public [SDW Lab release series](https://github.com/flying-coyote/sdw-lab-benchmarks/tree/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/export-atr727). Recheck the upstream manifest blob and read only published JSON fixtures whose SHA-256 is listed. Compare by release time inside each protocol segment. A stationary manifest provides no fresh observation. The source does not promise daily updates. Preserve the historical npm entry for [the deprecated Stripe integration](https://github.com/stripe/ai/blob/335fe82ee80360ef58431ed621446dcc5ecad105/README.md). Never substitute a hosted service.
6. Monitor [documented interface lists](doc-sources.json) for the four archive members plus A042, A043 and A094. Fingerprint names and, where covered, argument names. Check the right repository and path. A075 is a frozen extension manifest. Record document changes separately from catalog evidence. Check for new static sources on a missing or aging series. Keep a distinct series for every method or release channel. A tool list recorded as the declared version can differ from one recorded as latest.
7. For research, log both the eligible denominator and uncertainty. Compare results with and without log boundaries, quantify repeat rates and equal-size changes, and reproduce any new pattern with an inert control before proposing it for product use. Label internal repetitions as such. Exclude these 100 known observations from the unseen-family test. Keep detailed history and decisions private.

## Interpreting repeated measurements

The [revised method](METHOD.md) separates the publication window from observation time. Read research.observations_v2 in the output for the daily ledger, full record, trailing seven days and the fixed follow-up. Status on a member describes the last source result. Use new_dates to identify new daily events. Preserve separate research notes outside observations_v2.

For one-time migration from a state without by_member, supply the original signed gzip files for **every** historical publication together with --previous. Exact replay must recover each accepted publication and the stored daily member histories. The new status and counter maps are added only after this check. Old dates are excluded from new_dates. Retain the old state and stop if any check fails.

## Coverage and supplementary counts

See [historical coverage](BACKFILL.md) for all 72 members lacking a daily pair in the opening period. The daily reason and current observation age are calculated on every run. Only the daily source advances the daily denominator.

For a separate size-only series, obtain MANIFEST.csv at a fixed [Lowdown Data](https://github.com/PetShopBros/lowdown-data) commit, and the stdio_sandbox gzip files for dates after research.secondary_counts_v1.through. Include all dates from 23 October 2026 on initialization. Keep MANIFEST.csv and each YYYY-MM-DD.csv.gz together. Pass --counts DIR --counts-revision COMMIT_SHA to watch.py. GitHub repository and revision must be checked by the caller. The reader verifies paths, contiguous dates, file sizes, row counts, digests and correspondence to the roster. Baseline ingestion emits no alerts. Later additions appear under secondary.new_days and secondary.new_size_changes in the command output. Never treat a size observation as a digest or a failed attempt as zero.

If the supplementary source is unavailable, omit both options. The command reports secondary.checked=false and retains previous evidence. Never reissue old signals on an unchecked run. Keep source failures visible. Only commit the candidate state after the local confirmation succeeds.

## First five daily files

The 23–27 December 2026 files contained 371,096 rows including 480 matched rows for the same 96 identities. Of 384 adjacent pairs, 331 repeated a timestamp. Of the 53 later readings, four bridged the predecessor and current logs. One boundary had different digest values. Excluding those four leaves **49 comparable observations on 28 members, with 23 digest changes on 18 members**. In 16 of 23 the count was constant. Five of 38 comparable annotation pairs changed, each alongside a catalog difference. An independent internal SQL calculation including the boundaries found 24 differences, 17 at constant size.

| Publication UTC | Same reading | Log switch | Same digest on a newer reading | Changed digest | Changed with same count |
|---|---:|---:|---:|---:|---:|
| 24 Dec | 83 | 2 | 5 | 6 | 5 |
| 25 Dec | 83 | 0 | 7 | 6 | 4 |
| 26 Dec | 85 | 0 | 8 | 3 | 2 |
| 27 Dec | 80 | 2 | 6 | 8 | 5 |

At the last file's creation time only 16 of the 96 records were at most 24 hours old, 73 at most seven days old. The four release series have separate clocks. SDW contributed 30 archived fixtures for initializing those four records, with release timestamps only. Their historical transitions are outside the daily totals. Do not add these observations to the 452 earlier comparisons.

## Offline execution

Use Python 3.12 with cryptography for signed files and Node 22 or 24 for the RugSnare confirmation. Run inside this directory, outside the installed product. The output must be a new path. Keep the last accepted state until both checks succeed. The files named by the seven IDs in DOCS contain the unmodified UTF-8 documents specified by doc-sources.json.

```sh
python3 -B -m unittest discover -p 'test_*.py'
python3 -B watch.py --sdw "$SDW_DIR" --sdw-blob "$MANIFEST_BLOB" --docs "$DOCS" --out "$SEED" "$DAYS"/*.jsonl.gz
node confirm.mjs "$SEED"
python3 -B watch.py --previous "$SEED" --sdw-blob "$MANIFEST_BLOB" --docs "$DOCS" --out "$NEXT" "$NEW_DAY"
node confirm.mjs "$NEXT"
```

The SDW directory contains manifest.json and fixtures with the original relative paths. For initialization the upstream manifest at revision ec0aa2ee966978bd03926f963214ea2d8651b7b7 has Git blob 3d5030b11449974479c62b1710031b6a67ff316a and SHA-256 59f353c5df1745f823c5b8e1b99b5bbe5fdb3fa97906064d907d827eaae13b95. On subsequent runs supply the actual current manifest blob ID. When it changes, supply --sdw with the updated manifest and the newer matching verified fixtures. Without verification the four records are marked check_required. When no new daily file exists, omit the archive argument. Do not translate a repeated date into another observation or alert. A missing file may be retried. Recover an omitted older publication by replaying chronologically from the preceding saved state.

The confirmation runs only the pinned compareSnapshots function from the project's driftfeed.mjs, identical to the comparison routine in RugSnare 1.9.0-rc.4. A second CLI argument may specify the project source file explicitly. One catalog digest is treated as one key. No individual tool definition is inferred. A change to this routine requires explicit review and a new control run.

Data credits include A. Artamokhov, HISTOR daily baseline files, derived counts and dated digest comparisons, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), and flying-coyote, SDW Lab. Upstream documentation references are listed in doc-sources.json. Third-party tool definitions and persistent state are not shipped here. AI-assisted implementation and analysis.
