# Which calls still reach a tool after an update?

19 December 2026 · Local regression baseline · [Why we measured this](../../docs/research/meta-replay-2026-12.md)

An update can introduce a new argument while leaving an older call valid. We check both calls. Keeping the new one out says little about whether the old one still works.

## What reached the fixture

We ran the same 15 definition pairs on the [1.8.0 source](https://github.com/Paraphern/rugsnare/tree/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0/product) and [PR 79 at e9790c8](https://github.com/Paraphern/rugsnare/tree/e9790c8334518fb22e6fa88d3ba7d92c7c12c7c5/product). Each run used the actual RugSnare proxy modules with temporary signed pins, in-memory stdio streams and a separate loopback HTTP run. Every run used enforce mode. The results below are counts per revision, per transport. Both transports and both revisions agreed.

| Input example | Strict text | Reviewed text |
| --- | ---: | ---: |
| Accepted by both schemas | 2 / 13 | 4 / 13 |
| Only accepted by the new schema | 0 / 5 | 0 / 5 |
| Only accepted by the old schema | 0 / 2 | 0 / 2 |
| New schema outside the built-in evaluator's subset | 0 / 1 | 0 / 1 |
| Separate positive control with fresh pins for the new list | 18 / 18 | 18 / 18 |

The two common examples that always reached the mock were the unchanged tool and the reordered object keys. With `reviewed-text`, a repeated space and a dropped final period also passed. The host received the previously approved wording. Both modes held changes to words, digits, output shape and a combined edit. A request can still fit the input schema when a changed description justifies holding the tool.

The five new-only examples exercise an optional field on a closed object, the same change combined with a text edit, a larger enum, a nested enum and a replacement enum with no common value. An additional control starts with an **open** object. Its extra string field was already legal. The disjoint enum has no shared input and cannot improve the shared-call score.

## Reproduce

From the repository root on this research branch, with Node.js 24 and no package install, run

```sh
node repro/approval-scope/run.mjs > actual.json
git diff --no-index -- repro/approval-scope/expected.json actual.json
```

For another trusted local checkout of RugSnare, pass its root as the first argument. The runner imports its source modules. Run only code you trust. To repeat the two measured runs in a clone with both revisions available, use fresh directories.

```sh
git worktree add --detach ../scope-stable 1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0
git worktree add --detach ../scope-candidate e9790c8334518fb22e6fa88d3ba7d92c7c12c7c5
node repro/approval-scope/run.mjs ../scope-stable > stable.json
node repro/approval-scope/run.mjs ../scope-candidate > candidate.json
git diff --no-index -- repro/approval-scope/expected.json stable.json
git diff --no-index -- stable.json candidate.json
```

Both revisions report package version 1.8.0. Use the source revisions above to identify them. On Linux with Node.js 24.24.0, stdout matched [expected.json](expected.json). HTTP diagnostics go to stderr. [cases.mjs](cases.mjs) records the inputs and expected labels. [run.mjs](run.mjs) asserts transport parity and the current 1.8.0 decisions. A changed decision fails this regression until examined. Keep this baseline frozen when evaluating a new policy.

With Python 3 and `jsonschema` 4.26.0 available, run `python3 repro/approval-scope/check.py` to validate the expected examples against Draft 2020-12 and reconcile the saved counts. All 41 definite schema verdicts agreed. The remaining `anyOf` example validated independently, but the built-in checker returned `unknown`. We keep it separate. The check uses the two per-schema verdicts from `compareExamples`, since its overall status answers a different compatibility question.

## Limits

- We send an explicit complete list before and after each catalog update and count correlated requests at an inert receiver, even when the host-facing catalog hides a tool. Each catalog contains multiple tools. These counts describe examples, not independent change events, prompts, real traffic, completed work or attack prevention.
- The positive control starts a fresh proxy with separately signed definitions and tries only the 18 inputs the built-in checker accepts under the new definitions. It demonstrates reachability with new pins. It does not exercise a human review or the approval command. The original signed pins remain intact.
- The mock receives calls without interpreting them. The different treatment of new-only calls and controls follows catalog quarantine. This test does not establish per-call input validation. There is no live third-party service, client UI, missing refresh, return after absence or persistent denial in this comparison. Return behavior has a [separate probe](https://github.com/Paraphern/rugsnare/tree/e9790c8334518fb22e6fa88d3ba7d92c7c12c7c5/experiments/returning-tools).
- These selected cases cannot estimate production frequencies or update [Meta's Table 8](https://arxiv.org/html/2612.25397#S6.T8). Codex prepared and ran the checks for the project maintainer.
