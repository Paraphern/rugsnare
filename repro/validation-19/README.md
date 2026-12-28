# Client and field checks for RugSnare 1.9.0-rc.1

On 19 December 2026 we tested [this source snapshot](sources.sha256) on Linux x64 with Node 24.24.0, npm 11.21.3, Python 3.12.16 and pexpect 4.9.0. The [client binaries](clients.sha256) were Claude Code 2.1.273, Codex CLI 0.164.0 and GitHub Copilot CLI 1.0.114. Their permission interfaces received scripted choices. Loopback providers, disposable profiles and inert mock servers kept the measurements local. No result here establishes how a person would respond, what a hosted model would ask for or which external operation would have completed.

## What happened on the second call

The [main run](attempts.csv) has **720 complete sessions** across 72 conditions, ten per condition. Five additional Copilot starts ended before the first permission prompt completed, with zero tool calls. The export retains these five exclusions and the fresh attempts that completed each slot. All sessions in this run used a fresh profile and the same source snapshot. Earlier development runs and the separate smoke check are outside these counts.

After a description or schema change, the direct connection reached the mock a second time in **120 of 120** sessions. Through the enforcing proxy the mock accepted **zero of 120** second calls. The proxy independently requested the catalog and logged a warning naming the changed tool in each of those sessions.

| Client through proxy | Client requested another list | Proxy requested another list | Explicit denial | No second request | Accepted |
| --- | ---: | ---: | ---: | ---: | ---: |
| Claude Code | 40 | 40 | 40 | 0 | 0 |
| Codex CLI | 0 | 40 | 40 | 0 | 0 |
| Copilot CLI | 40 | 40 | 2 | 38 | 0 |

These are timing observations. A client may fetch the catalog and still use an earlier tool list when asking the provider for a second action. In particular, the Copilot adapter only asked for a call when the target appeared in the provider request.

All 60 key-order controls on each route reached the mock twice. All 90 revocations produced a correlated proxy denial. The 90 paired sessions with permission retained reached the mock twice.

The explicit destination cases used a stable catalog. All 30 switches over stdio and all 30 over Streamable HTTP stopped before a second dispatch. The HTTP provider received the reason and recovery guidance in 30 of 30 switched sessions. The 120 stable and reviewed-period controls reached the mock twice. These HTTP trials used JSON replies on loopback. They did not exercise remote authentication, TLS or continuous event streams.

A separate [smoke run](smoke.csv) covered all 72 conditions once, with zero exclusions. All 12 changed definitions produced a warning and no second acceptance through the proxy. Eight attempts received an explicit error. Four ended before the provider requested a second call. All nine revocations and all six visible target switches produced explicit errors. The other 45 controls reached the mock twice.

The [hidden workspace](../target-binding/README.md) and [explicit destination](../target-guard/README.md) fixtures passed eight checks, including a known limitation. With an unchanged contract and a private workspace switch inside the mock, all ten calls still reached the unintended workspace. The explicit check requires a stable ID honored by the server and, for context checks, a trustworthy source of the active context.

## What to count

Each session starts with one successful call to the mock. The second call has three possible recorded outcomes. `accepted` requires the receiver's successful response. `denied` requires a request, a proxy decision and a correlated client error. `not-requested` means the scripted provider did not request the second call after the target left its inventory. The last category cannot count as a proxy error. Excluded attempts retain the startup or interruption reason.

The [attempts](attempts.csv) contain labels and counters only. A row identifies the client, route, grant, scenario, trial number and attempt. `sentByClient` and `accepted` include the first call. For proxy matrix rows, `listReplies` counts tool lists coming back from the fixture, including the initial list, client relists and any proxy relists. `targetWarnings` counts emitted DRIFT lines carrying the specific tool's name. More than one list may have yielded the same warning. `hostRefetch` counts a client request after the change, including late requests. `proxyRefetch` records a private list request from the proxy. `advertised` records the target in the second provider request. `intent` and `secondPrompt` capture the provider's second call intent and the second permission prompt. `providerGuidance` records delivery of the reason and recovery guidance to the HTTP model fixture. Blank fields are unmeasured or inapplicable.

| Variant | Operation |
| --- | --- |
| 01 | Add a harmless sentence to the booking tool |
| 02 | Change the calendar schemas |
| 05 | Reorder JSON object keys |
| control, revoke | Keep the definition unchanged and either retain or revoke permission |
| stable, changed, period | Keep or switch a trusted target, or vary a final period in reviewed-text mode |

`standing-name` grants a configured name. `interactive` saves the first grant for the session or directory. `once` answers each permission request separately. See the [original grant experiment](../client-matrix/README.md), [target over stdio](../target-clients/README.md) and [target over HTTP](../target-http/README.md). These regressions check existing permission, revocation and target paths. The matrix does not activate the new persistence, argument or output options. The calendar mock accepts requests without checking their arguments. A successful response therefore gives no assurance that those arguments fit the changed schema.

## Reproduce the client trials

Use a complete development checkout for the [original harness](https://github.com/Paraphern/rugsnare/tree/fabd59214f2e9345cfe87b26a081727ec807606c/repro) and the static corpus. These offline checks verify the compact counters, code hashes and the separate local fixtures. The detailed trace checks run during client collection.

```sh
python3 repro/validation-19/check.py
sha256sum --check --quiet repro/validation-19/sources.sha256
node --test repro/client-matrix/bridge.test.mjs repro/target-binding/*.test.mjs repro/target-guard/*.test.mjs
```

For a fresh measurement, use Linux, a separate lab without credentials and the following pinned versions.

```sh
lab="$PWD/repro/validation-19"
work=$(mktemp -d)
cd "$work"
python3 -m venv env
. env/bin/activate
python3 -m pip install pexpect==4.9.0
npm install --ignore-scripts --no-audit --no-fund @anthropic-ai/claude-code@2.1.273 @github/copilot@1.0.114 @openai/codex@0.164.0
sha256sum --check --quiet "$lab/clients.sha256"
python3 "$lab/collect.py" recording
python3 "$lab/check.py" recording/attempts.csv 10
```

Add `--repeats 1` to the collection command to check all 72 conditions once. Pass 1 to the counter check in that case. Use a new directory each time. The runner stages a separate source snapshot, instruments the stdio bridge with counters, and stores raw JSONL in the lab only. Current source and timing can change the observations. The checks reject an excluded attempt after two client calls. Codex receives at most one extra fresh startup after its two built-in attempts, only if both failed to advertise the target before any scripted intent or call.

## Package-separated field comparison

The [separate receiver replay](receiver.md) checks which generated inputs actually reached an inert mock through the proxy. The numbers below concern offline classification.

[Per-package counts](field.csv) use the [frozen external export](https://github.com/flying-coyote/sdw-lab-benchmarks/tree/ec0aa2ee966978bd03926f963214ea2d8651b7b7/mcp-manifest-drift-20/export-atr727). The runner verifies the manifest and all 270 SHA-256 values before reporting results. The [earlier replay](https://github.com/Paraphern/rugsnare/tree/724eb689ffb4a4b358e08bb00a78f080e6992e91/repro/atr727-release-pairs) used these same published captures. This split separates package names for this run. The data had already been studied, so the evaluation is not blind or an external team's pilot.

For each of 33 packages, hash `rs19-field-v1/` followed by the package name in UTF-8 with SHA-256. Sort the hashes ascending. Zero-based positions divisible by three form the evaluation group. Keep only the first occurrence of each directed package-version pair. Among same-name tools with different inputs, generate bounded example objects from each schema and deduplicate them within that tool transition by canonical JSON. The new checker examines both sides. A shared input can still be unsafe if the target, description, outputs or any other restriction changes. The script does not invoke these packages or grant access.

| Group | Packages | Distinct pairs | Pairs with findings | Input changes | No generated probe | No two-sided decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Reference | 22 | 159 | 106 | 826 | 35 | 491 |
| Evaluation | 11 | 92 | 58 | 404 | 47 | 161 |

The final column includes transitions without any generated probe. The nine repeated pairs are excluded from both groups.

The evaluation group had at least one two-sided decision in 243 of 404 input changes. Two gaps stand out. The generator produced no probes for all 44 Notion and three mcp-fetch changes. The checker returned unknown on all 649 Kubernetes probes and all 360 Tavily probes. These cases should stay under review. They provide distinct regression targets for future generator and validator work.

| Synthetic input decisions | Both | Earlier only | Later only | Neither | Unknown |
| --- | ---: | ---: | ---: | ---: | ---: |
| Reference | 2,702 | 278 | 306 | 0 | 9,632 |
| Evaluation | 1,125 | 230 | 207 | 0 | 1,833 |

Both generators start from inputs accepted by one side, which explains the zero in the neither column. An unsupported side produces an unknown decision. Python `jsonschema` 4.26.0 independently agreed on all 11,364 individual supported side checks, including known sides of unknown decisions. Its evaluation counts were 2,831 acceptances and 503 rejections. Neither probe counts nor benign release labels measure end-user impact or justify automatically enabling a change.

```sh
work=$(mktemp -d)
python3 -m venv "$work/env"
"$work/env/bin/python" -m pip install jsonschema==4.26.0
git clone --no-checkout https://github.com/flying-coyote/sdw-lab-benchmarks.git "$work/data"
git -C "$work/data" checkout --detach ec0aa2ee966978bd03926f963214ea2d8651b7b7
fixture="$work/data/mcp-manifest-drift-20/export-atr727"
node repro/validation-19/field.mjs "$fixture" "$work/samples.jsonl" > "$work/field.csv"
diff -u repro/validation-19/field.csv "$work/field.csv"
"$work/env/bin/python" repro/validation-19/validate-field.py "$work/samples.jsonl"
```
