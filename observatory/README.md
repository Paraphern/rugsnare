# RugSnare direct observations

The [1,000-profile study](scale/README.md) combines the original 100 below and [900 additional packages](https://github.com/Paraphern/rugsnare/actions/workflows/direct-900.yml). Its `portfolio.json` joins reports only for the same UTC day. The two collectors retain separate histories.

[Daily runs](https://github.com/Paraphern/rugsnare/actions/workflows/direct-100.yml) · [100 fixed identities](members.json) · [Workflow](../.github/workflows/direct-100.yml)

The collector requests a daily listing for the 100 current IDs (A001–A074, R001 and A076–A100). The schedule requests 01:27 UTC (04:27 Moscow time). GitHub controls actual start times. Updating the roster on main also requests a collection. Use **Run workflow** on main for a retry. The six-member public drift feed continues separately. The direct series has no dependency on a third-party snapshot corpus. It uses primary package releases and two public hosted catalogs.

## How to read a run

Both panels send the RugSnare version from the checked-out `product/package.json` in `initialize`. The top-level `report.json` field `attemptClient` identifies that run's client. Check it against the run commit. Earlier reports lack this field and imported qualification data has no inferred client. On retries, attribute it only to rows accepted from this attempt (`at === attemptAt` with a successful attempt). A retained observation keeps its original source. Track client changes as a possible measurement effect while preserving the original drift signal. The observed package version, negotiated protocol and launch profile remain separate.

Open the report job and its `rugsnare-direct-100` artifact. The green job status means the collection and validation pipeline completed with at least one successful listing. Always check direct coverage, metadata-only coverage, missing IDs and the denominator for comparisons.

| File | Interpretation |
| --- | --- |
| coverage.csv | One row per ID with the name, accepted MCP observation or failure, release metadata and comparison flags |
| report.json, report.csv | The accepted observation plus the current attempt, with gaps and changes by field |
| latest.json | Per-tool digests from the latest successful observation of each ID, including any earlier day retained after a failure |
| attempts.json | Current normalized primary rows and independent local restart rows. These may differ from the accepted first observation |
| controls.json | Repeatability on 98 local packages within a single installation. Two HTTP profiles are excluded |
| roster-change.json | Identity change, old release metadata, reason for retirement and previous state digest |
| study.json | Denominators, field overlap and method cohorts. Can also be reproduced with the study command below |
| repeat.json | Same-day reruns only. Compares this attempt to the accepted daily state, independently of daily drift |
| series.jsonl | Daily records of counts, profiles, catalog and release fingerprints, comparison fields and gaps for up to 365 observed dates |

Parts expire after one day. Each report requests 90 days of artifact retention. Every successful run carries the rolling series forward. The archive is public repository data. It omits free text, raw listings, output streams and credentials. If a necessary artifact is missing or fails a check, the pipeline stops instead of silently starting a new history.

## Collection boundary

* The first panel used the IDs in [the research roster](https://github.com/Paraphern/rugsnare/blob/9b69255106a5b7662b07d784aa40950f45d02423/repro/archive-panel/members.csv). Package and hosted identities stay distinct. Star counts belong to the sampling date. The sample does not estimate ecosystem prevalence.
* For 74 npm packages, 21 PyPI packages and three Go releases, prepare a new volume from primary sources. npm installation scripts are disabled, pip accepts wheels only and the Go adapter verifies release digests. The isolated listing container runs as an unprivileged user with a read-only bundle, no network, an empty temporary home, no project checkout or Docker socket and no supplied service credentials. This measures the specific offline profile recorded in coverage.csv. A configured deployment can list different tools.
* The only hosted profiles are the existing public Context7 and DeepWiki URLs. Requests are limited to initialization, the initialized notification and paginated `tools/list`. No tool calls, prompt reads, resource reads or authenticated services. A hosted observation is specific to the provider response at that time.
* RugSnare supplies the pagination, canonicalization, native tool hash and HTTP transport. The comparison records name, description, input schema and output schema. Annotations, native hash differences and package releases are separate channels. A complete nonempty listing passes only after pagination finishes and names are unique. Empty catalogs are withheld for review to avoid automatic mass removals. Failure hints are untrusted categories and may need confirmation.
* For the 98 packages, a separate HTTPS metadata reader records the published version and a digest over the distribution checksums. PyPI includes all wheels and source distributions for the selected release. A file addition can change that fingerprint at a stable version. The resolved package version and registry version can differ. This is release evidence only.

## December 27 roster revision

The [retired Stripe proxy](https://github.com/stripe/ai/tree/ai-packages-final/tools/modelcontextprotocol) had no independent local catalog. Its A075 identity is archived in [the change record](roster-change.json). Financial software [EdgarTools](https://github.com/dgunning/edgartools) starts as R001. It runs the official PyPI AI extra and edgartools-mcp entry point. The transition accepts only the pinned prior state and series checksums. No package or catalog comparison crosses that boundary.

* **79 local_default and 2 public_http.** The previous 81 successful profile fingerprints are checked by a regression test.
* **14 offline_fixture.** These are 13 existing clients plus R001. Public, inert configuration values are applied to the networkless child only. A complete listing is scoped to the software in that profile. Do not infer access, availability or the tools visible to a signed-in account. Example vendor tests include [Sentry](https://github.com/getsentry/toolkit/blob/main/packages/mcp-server/test/bundle.test.mjs), [GitLab](https://github.com/zereight/gitlab-mcp/blob/60c39630c3d7e4204af0b00ce80b209a478f69ac/test/tools-list-budget.test.ts) and [Brave](https://github.com/brave/brave-search-mcp-server/blob/11c2711b32429dc0e867edc9ba8de34ebd857f78/src/docker.e2e.ts).
* **4 local_config.** A038 pre-unpacks the [bundled Linux binary](https://github.com/kajisho5/ffmpeg-skill/blob/v5.5.1/npm/ffmpeg-skill.js) without running install hooks. A049 uses the publisher's exact SheetJS distribution and [pinned integrity](https://github.com/Marker-Inc-Korea/AutoRAG/blob/954bd41c369f3fbcaa8a7a6c60dafe38eb0dd4c3/bun.lock#L1338). The exception applies only to the declared root dependency and other nonregistry resolutions fail validation. A053 has an empty project separate from home. A064 uses the documented [serve entry point](https://github.com/cocoindex-io/cocoindex-code/blob/v0.2.45/llms-install.md) in a disposable workspace.
* **1 builtins_only.** A019 selects [Apify's built-in groups](https://github.com/apify/apify-mcp-server#choose-which-tools-load) explicitly. No remote Actor definitions participate. Do not extrapolate to the default hosted or account-specific tool set.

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

For a normalized report directory, run `node observatory/study.mjs direct`. Verify its day and digest against latest.json. This analysis uses the actual attempt timestamp to avoid attributing a later restart to a retained earlier observation. In the 98 local controls, a new process starts in a separate container against the same read-only installation. The primary contributes to the daily series. The control is diagnostic only. An addition or removal in the control is a name-set warning. A shared change on the exact name hash and field marks potential variability. Other field changes stay separate. No warning suppresses a drift. Lack of a matching control stays unknown. A matching pair cannot establish that the package is deterministic.

1. Audit startup failures against supported public launch profiles. Keep access-dependent cases open until an appropriate owner-controlled test environment exists.
2. On the next observed date, tabulate matched pairs by package source and separately for the 28 with archival pairs, the 71 remaining from the historical gap cohort and the new ID separately. Record coverage losses as well as additions.
3. After seven days, compare continuous and gapped coverage, within-version changes, metadata-only updates and sensitivity to same-day instability. Keep the 100 identities fixed.

## First-day repeatability study · 2026-12-27

The [first attempt](https://github.com/Paraphern/rugsnare/actions/runs/52091231930) yielded 69 complete catalogs. Corrected launch profiles and resolving an identical wrapper entry point brought the [second attempt](https://github.com/Paraphern/rugsnare/actions/runs/52091658414) to 81. Of the 72 IDs with no within-window archival comparison in the December 23–27 study, 61 produced a direct baseline. The [main run](https://github.com/Paraphern/rugsnare/actions/runs/52092136510) reproduced 81 available catalogs and 98 package metadata readings. The observed profiles contained 2,639 tools in total, counting repeated names across profiles. These are first-day results, with no cross-day pairs.

* A041 had one varying description on the same name across three attempts at version 0.3.9. Its catalog stayed at 25 names. Count this as within-version variability. Confirm the cause independently before discounting future differences.
* A096 moved from 4.12.2 to 4.13.0 between attempts. All 36 names matched, but one input schema and a different description changed. The original main run marked a version transition as different_setup. Replaying the same parts with the updated comparator separates release_catalog_change from release_same_catalog and from a real profile boundary. The first accepted version remains the daily baseline.
* The remaining 79 profiles matched exactly between the accepted daily state and main. Nineteen IDs had only release evidence. No first-day difference enters the inter-day numerator.

## Full-panel observation · 2026-12-27

[The production run](https://github.com/Paraphern/rugsnare/actions/runs/52095716497) returned 100 nonempty paginated catalogs in one attempt with 3,249 tool records. The 98 package releases also had primary metadata. This result includes 18 recovered original profiles and 14 tool records from R001. The 99 retained IDs contribute 3,235 records. Count per profile, since identical tools may occur in multiple profiles.

| Contrast | Eligible | Result |
| --- | ---: | --- |
| New process, same installed bundle | 98 | 97 identical, 1 varying description |
| Earlier day-opening version still installed | 79 | 78 identical, 1 varying description |
| New version installed that day | 2 | 2 catalogs changed at unchanged counts |
| Adjacent observed dates | 0 | Await the following observation |

A041 changed the same description in a restart 596 milliseconds after the initial reading. Both had 25 tools and version 0.3.9. This rules out a package-version update as a necessary condition for this observation. It does not identify the text or the cause.

A069 (gflow-cli 0.123.0 to 0.124.0) kept all 41 names. Seven tools changed input schema, three of those also changed description. A096 (sceneview-mcp 4.12.2 to 4.13.0) kept all 36 names. Two distinct tools changed, one in input and one in description. Both new versions matched their own cold restarts. A count-only rule missed both examples. This is a two-transition observation, not an estimate of detector accuracy.

Use the tuple of ID, profile, protocol, earlier and later catalog fingerprints to link a within-day observation to a later daily confirmation. Retain both timestamps but count a transition only once when summarizing unique changes. Same-day data cannot establish a full-day incidence rate. The first fixed-panel run predates inclusion of study.json in the workflow. Recreate it offline with the documented command.
