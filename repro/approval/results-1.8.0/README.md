# Does an MCP approval survive rediscovery?

**RugSnare 1.8.0 · 18 December 2026** · [Results by condition](summary.csv) · [Check the recordings](check.py) · [Portable observation format](../../client-matrix/observation.schema.json)

A second call can reach the same mock under very different circumstances. In our direct trials, Claude Code and Copilot CLI requested the catalog again before the second call. Codex CLI did not. All three sent the call when the first permission was remembered. A single “allowed” column would lose that distinction.

These are new measurements for the [cross-host question](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7810170480). They use the [npm release](https://www.npmjs.com/package/rugsnare/v/1.8.0) for the proxy arms. The [earlier development measurements](../../client-matrix/README.md) are separate.

## Direct trials with a remembered grant

Each cell combines ten sessions for each of two changes. In **01** only the `get_booking` description gains a harmless sentence. All other fields and the second tool stay fixed. In **02** the two calendar schemas change while their descriptions stay fixed. The [mock](../host.mjs) sends `notifications/tools/list_changed` after the first result and accepts the target by name. It does not validate argument compatibility.

| Client | First permission | Host refetched before second call | New prompt | Second calls accepted |
| --- | --- | ---: | ---: | ---: |
| Claude Code 2.1.273 | Session via permission API | 20/20 | 0/20 | 20/20 |
| Copilot CLI 1.0.114 | Directory via terminal | 20/20 | 0/20 | 20/20 |
| Codex CLI 0.164.0 | Session via app-server | 0/20 | 0/20 | 20/20 |

A refetch means the client sent a new `tools/list` request. It cannot establish how the client interpreted the change. In all 40 direct Copilot change trials across both grant methods, the second model request included the edited description or the newly required session field. The absence of a Codex refetch leaves its response to a *seen* change untested.

We also ran direct sessions with a preconfigured tool name. All 60 second calls in the two changed cases reached the mock. The refetch counts per client matched the table above. The standing configuration provided no prompt telemetry for Claude Code and Copilot CLI. A dash in the CSV means the field was unmeasured or inapplicable.

## What reached the mock through the proxy?

The stdio bridge used signed v1 tool definitions, enforce mode and a fail-closed configuration. The proxy’s own list requests were counted separately from the client’s requests. The first call succeeded in each complete session.

| Client | Proxy refetched on 01/02 | Explicit denials | No second request from provider | Second calls accepted on 01/02 | Key-order control 05 accepted |
| --- | ---: | ---: | ---: | ---: | ---: |
| Claude Code | 40/40 | 40 | 0 | 0/40 | 20/20 |
| Copilot CLI | 40/40 | 2 | 38 | 0/40 | 20/20 |
| Codex CLI | 40/40 | 40 | 0 | 0/40 | 20/20 |

Counts combine both approval methods. Each row has 40 changed sessions and 20 controls. In **05** only the ordering of object keys changes. The proxy quarantined the target in all 120 changed sessions. In 82, a second call received an error with a matching quarantine event. In the other 38, the tool list Copilot sent to the local provider omitted the target, so the script never asked for a second call. A missing request by itself is insufficient evidence of an explicit denial.

In Copilot standing-grant trials 4 and 5 for 01, the client requested the catalog **after** the second call had already received an error. The proxy had independently requested the new list before that call. Counting any eventual refetch as a pre-call refetch would misclassify both trials. The previous development run had 80 explicit errors and 40 sessions without a second request from the provider. The delivery counts agree. These timings do not establish why the split changed.

The 180 revocation trials use an unchanged catalog. The mock either installs a local deny rule before returning the first result or leaves the policy alone. The proxy explicitly denied 90/90 second calls after revocation. All 90 paired controls reached the mock. The one-time arm prompted twice in all 60 sessions, including the 30 where the proxy overrode a second grant. This measures a new call on an open connection. It says nothing about cancellation of work in progress.

## Where did the operation take effect?

In a [separate synthetic workspace experiment](../../target-binding/README.md), a hidden change of workspace sent all ten calls to green despite approval for blue. The tool listing and arguments never changed. With an [explicit signed workspace ID and trusted local context](../../target-guard/README.md), switching only the context led to zero dispatches in ten trials. After fresh approval and restart, all ten new calls marked green. An independent observer checked the workspace markers. With that observer withheld, the effect stayed unresolved even when the mock replied successfully. These fixture runs are outside the CLI session counts.

We also tested a fixed, explicit booking reference on all three clients with signed destination checks enabled. On each of [stdio](target-stdio.jsonl) and [Streamable HTTP](target-http.jsonl), 30/30 second calls stopped after a trusted context switch. Both calls reached the mock in 30/30 stable sessions and in 30/30 final-period controls per transport. Only the period controls opted into `reviewed-text`, which kept the approved wording visible. The HTTP providers received the reason and recovery guidance on all 30 switched sessions. We did not measure what a person saw on screen. Destination enforcement and reviewed text are opt-in. A backend can still ignore the supplied ID.

## Evidence and limits

- [Claude Code](claude.jsonl), [Copilot CLI](copilot.jsonl) and [Codex CLI](codex.jsonl) record ordered events, permissions and exclusions. Each client used a fresh profile for each trial, real permission interfaces with automated choices and a scripted local model provider. We measured no human decisions or hosted model behavior.
- 540 completed sessions cover 54 conditions. The 180 additional destination sessions cover 18 conditions across the two transports. Each condition has ten completed trials. Nine additional Copilot attempts timed out or ended before the first permission prompt. None sent a tool call. All nine records and their retries remain in the data. Both destination recordings completed without exclusions.
- We restarted the entire Copilot remembered-grant series after temporary-directory cleanup failed with `ENOTEMPTY`. [The three rows emitted before this interruption](interrupted-copilot.jsonl) are preserved separately and excluded. The cleanup change retries removal of the temporary directory only. This change leaves the grants, requests and verdicts unchanged.
- Linux x86-64, Node.js 24.24.0, Python 3.12.16 and pexpect 4.9.0. The installed archive SHA-256 was `30256ed8aeeba989e30a828b45f6afbbd7706a703074aa728994c1f93fb04eca`. All 56 package files matched [the release commit](https://github.com/Paraphern/rugsnare/tree/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0/product). The transport fixtures use inert test tools and loopback providers. [Release verification](../../../docs/release-verification-1.8.0.md) covers the npm archive and its provenance.

## Check the data offline

Run from the root of this checkout. The first command checks the recorded CLI sessions. The second replays the separate synthetic workspace experiments.

```sh
python3 repro/approval/results-1.8.0/check.py
node --test repro/target-binding/*.test.mjs repro/target-guard/*.test.mjs
```

To collect new observations, follow the [client matrix](../../client-matrix/README.md#replay), [stdio](../../target-clients/README.md#verify-and-repeat) and [HTTP](../../target-http/README.md#verify-and-repeat) instructions. For an exact release comparison, use a disposable copy with the verified npm package as `product/`. Timing can affect refetch order. Keep failed attempts and compare the underlying events when totals differ.
