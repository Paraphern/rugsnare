# RugSnare direct observations

[Daily runs](https://github.com/Paraphern/rugsnare/actions/workflows/direct-100.yml) · [100 fixed identities](members.json) · [Workflow](../.github/workflows/direct-100.yml)

The collector requests a daily listing for every ID from A001 to A100. The schedule requests 01:27 UTC (04:27 Moscow time). GitHub controls actual start times. Updating the roster on main also requests a collection. Use **Run workflow** on main for a retry. The six-member public drift feed continues separately. The direct series has no dependency on a third-party snapshot corpus. It uses primary package releases and two public hosted catalogs.

## How to read a run

Open the report job and its `rugsnare-direct-100` artifact. The green job status means the collection and validation pipeline completed with at least one successful listing. Always check direct coverage, metadata-only coverage, missing IDs and the denominator for comparisons.

| File | Interpretation |
| --- | --- |
| coverage.csv | One row per ID with the name, accepted MCP observation or failure, release metadata and comparison flags |
| report.json, report.csv | The accepted observation plus the current attempt, with gaps and changes by field |
| latest.json | Per-tool digests from the latest successful observation of each ID, including any earlier day retained after a failure |
| repeat.json | Same-day reruns only. Compares this attempt to the accepted daily state, independently of daily drift |
| series.jsonl | Daily records of counts, profiles, catalog and release fingerprints, comparison fields and gaps for up to 365 observed dates |

Parts expire after one day. Each report requests 90 days of artifact retention. Every successful run carries the rolling series forward. The archive is public repository data. It omits free text, raw listings, output streams and credentials. If a necessary artifact is missing or fails a check, the pipeline stops instead of silently starting a new history.

## Collection boundary

* The panel follows the IDs in [the research roster](https://github.com/Paraphern/rugsnare/blob/9b69255106a5b7662b07d784aa40950f45d02423/repro/archive-panel/members.csv). Package and hosted identities stay distinct. Star counts belong to the sampling date. The sample does not estimate ecosystem prevalence.
* For 75 npm packages, 20 PyPI packages and three Go releases, prepare a new volume from primary sources. npm installation scripts are disabled, pip accepts wheels only and the Go adapter verifies release digests. The isolated listing container runs as an unprivileged user with a read-only bundle, no network, an empty temporary home, no project checkout or Docker socket and no supplied service credentials. This measures the default offline profile. A configured deployment can list different tools.
* The only hosted profiles are the existing public Context7 and DeepWiki URLs. Requests are limited to initialization, the initialized notification and paginated `tools/list`. No tool calls, prompt reads, resource reads or authenticated services. A hosted observation is specific to the provider response at that time.
* RugSnare supplies the pagination, canonicalization, native tool hash and HTTP transport. The comparison records name, description, input schema and output schema. Annotations, native hash differences and package releases are separate channels. A complete nonempty listing passes only after pagination finishes and names are unique. Empty catalogs are withheld for review to avoid automatic mass removals. Failure hints are untrusted categories and may need confirmation.
* For the 98 packages, a separate HTTPS metadata reader records the published version and a digest over the distribution checksums. PyPI includes all wheels and source distributions for the selected release. A file addition can change that fingerprint at a stable version. The resolved package version and registry version can differ. This is release evidence only.

## Comparison rules

The first usable observation per identity per UTC day wins. A retry can fill a miss. The prior successful observation survives errors. A protocol or launch profile change starts a new baseline. A gap comparison spans the full interval and cannot locate the change on a particular date. Report both the number of comparable IDs and how many of them changed. Keep additions, removals, changes on retained names and same-size drift separate. Review annotation-only and native-hash-only changes separately.

Profiles describe the launch recipe and runtime image series. Image IDs are logged in the jobs. Transitive dependency updates, environment changes and variable server descriptions may affect repeatability. A difference does not establish a behavioral change or intent. Do not mix the legacy feed, archival, metadata-only and direct denominators.

## Reproduction and follow-up

Use Node 24 and Python 3.12 or newer from the repository root. Tests use synthetic inputs.

```sh
node --test observatory/*.test.mjs
python3 -m unittest discover -s observatory
```

With a first report and the eight later parts for the same UTC date, run `node observatory/repeat.mjs first/latest.json second/parts`. This study separates same-day repeatability from daily drift. Compare the printed accepted digest with the second report.

1. Audit startup failures against supported public launch profiles. Keep access-dependent cases open until an appropriate owner-controlled test environment exists.
2. On the next observed date, tabulate matched pairs by package source and separately for the original 28 and other 72 research IDs. Record coverage losses as well as additions.
3. After seven days, compare continuous and gapped coverage, within-version changes, metadata-only updates and sensitivity to same-day instability. Keep the 100 identities fixed.

## First-day repeatability study · 2026-12-27

The [first attempt](https://github.com/Paraphern/rugsnare/actions/runs/52091231930) yielded 69 complete catalogs. Corrected launch profiles and resolving an identical wrapper entry point brought the [second attempt](https://github.com/Paraphern/rugsnare/actions/runs/52091658414) to 81. Of the 72 IDs with no within-window archival comparison in the December 23–27 study, 61 produced a direct baseline. The [main run](https://github.com/Paraphern/rugsnare/actions/runs/52092136510) reproduced 81 available catalogs and 98 package metadata readings. The observed profiles contained 2,639 tools in total, counting repeated names across profiles. These are first-day results, with no cross-day pairs.

* A041 had one varying description on the same name across three attempts at version 0.3.9. Its catalog stayed at 25 names. Count this as within-version variability. Confirm the cause independently before discounting future differences.
* A096 moved from 4.12.2 to 4.13.0 between attempts. All 36 names matched, but one input schema and a different description changed. The original main run marked a version transition as different_setup. Replaying the same parts with the updated comparator separates release_catalog_change from release_same_catalog and from a real profile boundary. The first accepted version remains the daily baseline.
* The remaining 79 profiles matched exactly between the accepted daily state and main. Nineteen IDs had only release evidence. No first-day difference enters the inter-day numerator.
