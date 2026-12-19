# Does an approved tool need a fresh decision after it disappears?

On 19 December 2026 the stdio proxy in [RugSnare](https://github.com/Paraphern/rugsnare) 1.8.0 blocked a request while its tool was missing from an explicitly refreshed list. On return with the exact approved contract it forwarded the request without a new contract alert. A changed description, input schema or output schema stayed in quarantine in enforce mode. A separate local revocation stopped an unchanged return at dispatch.

## Scope and attribution

[Table 8 of The Name Is Not the Tool](https://arxiv.org/html/2612.25397v1) motivated this test. The authors counted 57 of 81 return events without a hold, warning or refusal for the tested revision. That metric counts events. It does not imply 57 successful attacks. Section 6.4 discusses whether approval should survive absence. The [artifact notice](https://github.com/facebookresearch/mcp-tool-authorization/blob/main/NOTICE.md) records the source revision used in both adapters.

This project-side experiment exercises two actual local CLIs and a synthetic stdio fixture. It does not replay the authors' corpus or adapters, estimate a new percentage, or test a deployed service. A scripted client makes complete, one-page `tools/list` requests within one session. We did not test HTTP, notifications, restarts, changing permissions or partial listings. There is no model, external endpoint, registry request or credential. An AI agent prepared and ran the experiment for the project maintainer.

## Repeat locally

Use Node.js 24 (tested on Linux, v24.24.0). Run from a checkout containing this probe with both historical commits already available. No npm installation is needed. The two paths below must be absent before the worktrees are added.

```sh
git worktree add --detach ../rt-160 d51fb0b1e55fd119d6463a497c4a8e35b9a9a5ce
git worktree add --detach ../rt-180 1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0
node experiments/returning-tools/probe.mjs ../rt-160 ../rt-180 > ../returning.jsonl
diff -u experiments/returning-tools/results.jsonl ../returning.jsonl
```

The recorded run used the same revisions, fetching each CLI and its module graph via GitHub and matching all 88 file contents to their Git blob IDs. Three runs of 29 isolated sessions each produced the same JSONL. SHA-256 for one run is `5db947c17d9b27827df97c175978c100f5eac873360295f9a76348800212e557`. These are deterministic repetitions of scripted conditions.

Each session scans the local catalog, generates an ephemeral test key using `receipts sign`, signs the baseline on a second scan, then starts the proxy with `--fail-closed`. The client checks that the original `lookup` works and requests a fresh list containing only `status`, except for the continuous control. The fixture records each request before responding. It rejects a request for an absent tool, so a forwarded request during absence is distinct from a successful call. The other tool, `status`, must keep working. Temporary directories and test keys are removed after the session.

## Observations

| Enforce mode, per repetition | 1.6.0 requests forwarded | 1.8.0 requests forwarded | Contract alert on final list |
|---|---:|---:|---|
| Continuously present | 1 | 1 | none |
| While absent, per attempted call | 1 | 0 | n/a |
| Identical return, no call attempted during absence | 1 | 1 | none |
| Identical return after an attempted call during absence | 1 | 1 | none |
| Changed description | 0 | 0 | DRIFT |
| Added optional input | 0 | 0 | DRIFT |
| Added output schema | 0 | 0 | DRIFT |
| New name | 0 | 0 | NEW |
| Identical return with explicit local revocation | n/a | 0 | none, revocation logged on call |

Observe mode forwarded all tested requests and reported the changed contracts and new name. In the JSONL, `absentForwarded: null` means no call was made during absence. `finalListed` records client visibility and `finalForwarded` counts matching request IDs at the fixture. The explicit denial control demonstrates why visibility alone is insufficient.

## Interpretation

The 1.8.0 [list handler](https://github.com/Paraphern/rugsnare/blob/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0/product/src/proxy.js#L469-L488) refreshes declared names. Its [contract check](https://github.com/Paraphern/rugsnare/blob/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0/product/src/proxy.js#L519-L582) still uses saved approvals. A consumer requiring review on reappearance would need a separate lifecycle policy. Such a policy should distinguish a confirmed removal from a timeout, a partial page or a change in discovery scope. This probe characterizes existing behavior and does not change policy.

## Tested prototype

[Apply and test the session-local return notice](NOTICE-TEST.md) to record an identical return after a complete absence. The patch is optional. It does not change authorizations.
