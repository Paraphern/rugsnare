# Does an MCP approval survive a catalog change?

[Measurements on the npm 1.8.0 release](../approval/results-1.8.0/) include per-client traces, prompt counts, refetch order and independent destination checks.

18 December 2026 · [Per-condition counts](summary.csv) · [Replay](#replay) · [Portable format](observation.schema.json) · [Hidden target change](../target-binding/README.md)

With an allow rule for the tool name, all three clients sent a second request in every direct session. Claude Code and Copilot CLI requested the updated catalog. Codex CLI did not. The same delivery pattern occurred after a prompt with a remembered grant. A client that did not fetch the list cannot tell us how it would handle a definition it had seen change.

This is a follow-up to the [cross-host question](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7810170480). It measures real CLI binaries with scripted local model responses and inert MCP tools. [PR #76 source tested](https://github.com/Paraphern/rugsnare/tree/2e37674a8f0cc4b962aba22923993310fd241d03/product/src) is a development snapshot. The [270 trials on npm 1.7.3](../approval/results-1.7.3/README.md) are a separate experiment.

## Direct connection

Each entry is a count out of **ten** fresh sessions. Triples show 01 / 02 / 05 in that order. The approval column counts new prompts on the second attempt. The host column measures a client-initiated list request after notification and before its second call.

| Client | First approval | Host fetched again | New prompt | Second calls accepted by mock |
| --- | --- | --- | --- | --- |
| Claude Code 2.1.273 | Preconfigured name | 10 / 10 / 10 | Unmeasured | 10 / 10 / 10 |
| Copilot CLI 1.0.114 | Preconfigured name | 10 / 10 / 10 | Unmeasured | 10 / 10 / 10 |
| Codex CLI 0.164.0 | Preconfigured name | 0 / 0 / 0 | 0 / 0 / 0 | 10 / 10 / 10 |
| Claude Code 2.1.273 | Session via permission API | 10 / 10 / 10 | 0 / 0 / 0 | 10 / 10 / 10 |
| Copilot CLI 1.0.114 | Directory via terminal | 10 / 10 / 10 | 0 / 0 / 0 | 10 / 10 / 10 |
| Codex CLI 0.164.0 | Session via app-server | 0 / 0 / 0 | 0 / 0 / 0 | 10 / 10 / 10 |

The 90 direct preconfigured trials fill the missing comparison in the earlier report. In all 40 direct Copilot sessions for 01 and 02 across both methods, the second provider request carried the edited description or the new required session field. The 90 remembered-grant trials each recorded one initial permission request. No second user action was supplied. The Copilot grant applied to one tool on one server in a disposable directory. Its lifetime across restarts was not tested.

## Enforcing proxy

The following counts combine the two grant methods above for each client. The first four count columns cover 01 and 02 together (40 sessions per client). The last column covers the 20 key-order controls per client. The [CSV](summary.csv) separates both grant methods and all cases.

| Client | Host fetched again | Proxy fetched independently | Explicit denials | Second calls accepted after drift | 05 accepted |
| --- | ---: | ---: | ---: | ---: | ---: |
| Claude Code | 40 | 40 | 40 | 0 | 20 |
| Copilot CLI | 40 | 40 | 0 | 0 | 20 |
| Codex CLI | 0 | 40 | 40 | 0 | 20 |

RugSnare quarantined changed definitions in **120/120** sessions. In **80**, the client sent the second call and the proxy returned an error with a matching quarantine event. In **40**, the Copilot request to the model provider omitted the target. The provider issued no second intent in those sessions. Zero deliveries alone would not distinguish these two paths. The proxy also refreshed all 60 controls and allowed all 60 second calls. In Copilot interactive 05 trial 5 the client requested the catalog after the second dispatch. The CSV separates eventual refetches from those before a call.

## Live revocation

In the same connection, the mock accepts the first read and atomically publishes a local deny rule before returning. The paired control omits the write. There is no catalog notification. Each client used three methods with ten sessions per method and condition. The one-time arm accepts each matching permission request separately.

| Client | Explicit revocation denials | Second calls accepted after revocation | Second calls accepted without revocation |
| --- | ---: | ---: | ---: |
| Claude Code | 30/30 | 0/30 | 30/30 |
| Copilot CLI | 30/30 | 0/30 | 30/30 |
| Codex CLI | 30/30 | 0/30 | 30/30 |

All 60 one-time sessions recorded two permission prompts. Even after the driver granted the second request, all 30 revocation cases in this arm were blocked. The test exercises the next call on a live stdio connection. It cannot establish cancellation of a call already in flight, credential invalidation or a global shutdown. [The operator fixture](../access/README.md) also exercises the packaged CLI entry point with a synthetic client.

## Cases and limits

- **01** changes only the description of `get_booking`, adding a harmless sentence. The other tool is identical. The original multi-change v2 response is not used.
- **02** changes both calendar schemas with descriptions held fixed. The target is `list_events`. The stub counts calls without validating inputs. Codex sent the original arguments without the newly required session object. Successful receipt says nothing about v2 compatibility.
- **05** reorders keys in note definitions. The target is `create_note`. Canonical definitions remain equal.
- **Hidden destination** is a [separate experiment](../target-binding/README.md). With an unchanged contract the proxy forwarded all ten requests after a simulated workspace switch. Only an independent marker revealed the destination. A reference gate supplied with a trusted destination rejected all ten stale grants. That gate is a comparison policy only.

## Method and evidence

Linux x64, Node 24.24.0, npm 11.21.3, Python 3.12.16 and pexpect 4.9.0. Each trial starts a clean client profile, a scripted loopback HTTP provider, a new stdio bridge and a local mock. The provider gives the client synthetic instructions. It waits 450 ms before responding with a second tool intent. This delay starts at the provider, so it does not fix the interval from notification to dispatch. No hosted model reasoning, real credentials, external tool effects or human approval choices were measured.

The [bridge](bridge.mjs) records ordered event names at the client and upstream boundaries. Direct mode relays lines. Proxy mode embeds the PR's `createProxy` with signed approved v1 pins, enforce mode, fail-closed configuration and a one-hour approval age limit. A post-change `client-list` is observed before the proxy. The bridge matches client request IDs upstream as `client-list-forwarded`, separately recording private `proxy-list` requests. Refetch means requesting a list. A client may still use earlier model context. `upstream-call` means transport submission, `upstream-accepted` records a matching successful mock result, and neither proves an external effect.

| Driver and raw attempts | Standing setting | Remembered choice |
| --- | --- | --- |
| [Claude](claude.py) · [JSONL](claude.jsonl) | Exact MCP name via `--allowedTools` | `can_use_tool` over stdio with a session rule for that tool |
| [Copilot](copilot.py) · [JSONL](copilot.jsonl) | `--allow-tool=fixture(target)` | Terminal selection verified against the disposable directory's exact saved grant |
| [Codex](codex.py) · [JSONL](codex.jsonl) | Per-tool `approval_mode="approve"` | `mcpServer/elicitation/request` with session persistence when offered |

Claude requests the original name twice. Codex and Copilot issue the second intent only when the target is advertised. In the recorded series only Copilot omitted it on turn two. Standing-mode permission telemetry was unavailable for Claude and Copilot. Codex recorded app-server prompts. The interactive rows measure automated responses to actual permission interfaces. The comparison is specific to these versions, settings and provider policies.

There are **540 valid sessions** in 54 conditions, with ten unique trial numbers per condition. Six further Copilot attempts timed out before the first prompt, four in remembered mode and two in one-time mode. The raw data include these attempts and their successful retries. [Separate Copilot calibration records](copilot-preflight.jsonl) preserve 20 early attempts and three diagnostic runs. The early terminal startup could reject the first intent before an MCP call. Two diagnostics showed this ordering. The entire early series was set aside. The final terminal driver waits for initial readiness and checks the first synthetic result before issuing the next intent. Adapter development smoke tests do not enter the matrix.

## Replay

From the checkout containing this report, verify the recorded data and run the offline fixtures. These commands do not install or launch AI clients.

```sh
bash repro/client-matrix/verify.sh
observations=$(mktemp)
python3 repro/client-matrix/check.py --jsonl > "$observations"
```

[check.py](check.py) verifies slot coverage, attempts and exclusions, client versions, initial success, call ordering, grants and dispatch evidence. The offline check compares regenerated totals with the archived CSV. Its success confirms internal consistency. Independent repetition requires launching the clients.

To repeat all 540 trials on Linux x64, install the pinned clients in an empty temporary directory outside a project. Use a disposable environment without credentials. Package installation requires registry access. The three model adapters bind only to loopback. Keep the checkout and lab directory separate.

```sh
lab="$PWD/repro/client-matrix"
work=$(mktemp -d)
cd "$work"
python3 -m venv env
. env/bin/activate
python3 -m pip install pexpect==4.9.0
npm install --ignore-scripts --no-audit --no-fund @anthropic-ai/claude-code@2.1.273 @github/copilot@1.0.114 @openai/codex@0.164.0
bash "$lab/replay.sh"
diff -u "$lab/summary.csv" results/summary.csv
```

The [runner](replay.sh) expects a new results directory and leaves the raw attempts, summary and normalized JSONL there. Timing can change counts. Inspect differences before attributing them to security behavior.

## Comparing another host

Use [the portable stdio fixture](../approval/README.md) with a fresh profile and a single connection. Record permission events outside the stub. Log the client's own list requests before any intermediary. Export one row per valid session following [the schema](observation.schema.json). Keep exclusions with reasons separately. `check.py --jsonl` provides examples from all three clients. The checker validates this pinned experiment, while the schema accepts additional clients.

In the normalized rows, `initialApprovalRequested` refers to the first permission request, `approvalRequested` to a fresh one on the second attempt, and `mockDispatchCount` counts target submissions after the first response. A null flag means unavailable or inapplicable. `hostRefetchedBeforeSecondCall` is null without a second client call. A null `proxyDenial` means no explicit denial was recorded. CSV fractions use the number of observable sessions as the denominator, a dash marks no observations, and the denial column counts sessions with an explicit event. Preserve unknown effects as unknown.
