# Runtime MCP integrity roadmap

**25 December 2026 · Stable [1.8.0](https://github.com/Paraphern/rugsnare/releases/tag/v1.8.0) · 1.9 release candidates**

Keep each tool call within the permission the operator reviewed. Preserve routine work where we can demonstrate the call is still covered. Start with stale approvals, then measure how much unnecessary quarantine we can safely remove. The periods below are planning windows. Each step depends on the evidence from the previous one. There is no release date.

## 1.9 review update · 25 December 2026

[RC4 in draft PR #84](../docs/1.9.0-rc.4.md) adds six items. The first five operate on local files. The last one is an optional runtime restriction. Review and promotion remain separate decisions.

| Priority | Implemented for review | Acceptance check |
| --- | --- | --- |
| High | Extend Unicode review for lookalike names and hidden characters | Show positions without disclosing input fields. Do not normalize the names used for calls. |
| High | Review nested schema parameters | Identify visually similar siblings and potential delivery endpoints. Keep ordinary URI arguments quiet. |
| High | Separate contract and extra metadata digests | A metadata-only edit changes only the extras digest and affected per-tool pin. Leave existing signed pins and surfaceHash alone. |
| Medium | Produce Merkle inclusion proofs for named report sections | Verify one section using an independently supplied root. Reject modified values, wrong names and incorrect paths. |
| Medium | Compare MTL/1 catalogs | Check the pinned draft vectors. Keep the alternate HU-AEGIS extras calculation explicit. |
| Medium | Offer catalog-wide quarantine per server | Exercise stdio and HTTP. Keep the default per-tool scope. Require explicit selection, signed pins and enforce mode. |

The release decision still needs evidence of continued service. Count requests actually delivered to an unaffected tool separately from requests held for review. A signal in an offline report cannot revoke or confer authorization. A formatting-only change recognized by the proxy must never extend one tool's hold to its neighbors.

## What drives the priorities

[Table 8 of the Meta preprint](https://arxiv.org/html/2612.25397#S6.T8) evaluated RugSnare **1.6.0**. Both modes signaled on 99.1% of recorded changes. The returning tool itself went unflagged in 57 of 81 return events. In enforce mode 63.7% of the shared valid probes stopped temporarily and 0% remained blocked after simulated review. That is a cost to investigate. The study did not measure production interruptions, attacks stopped or a product ranking. [Study notes and comparison with 1.8.0](research/meta-replay-2026-12.md).

In [our 1.8.0 client trials](../repro/approval/results-1.8.0/README.md), remembering approval, receiving a new list and sending a call were separate events. In the [return probe](https://github.com/Paraphern/rugsnare/tree/e9790c8334518fb22e6fa88d3ba7d92c7c12c7c5/experiments/returning-tools), 1.8.0 blocked an absent name after refresh but let it resume on an identical return. [PR #79](https://github.com/Paraphern/rugsnare/pull/79) adds a notice and an optional hold. The hold lasts only for the proxy process. These changes remain under review.

### A repeatable baseline for new work

The [local comparison and runner](https://github.com/Paraphern/rugsnare/tree/84630f98d780afc6c9362a16b0a32a0bc4e51711/repro/approval-scope) cover 15 definition pairs, 21 example calls and a separate fresh-pin control. We got the same results on 1.8.0 and PR #79 at `e9790c8`. Counts below are per revision, per transport. Both stdio streams and loopback HTTP used explicit complete listings in enforce mode.

| Reached the inert receiver | Strict | Reviewed text |
| --- | ---: | ---: |
| Input valid only under the newer schema | 0/5 | 0/5 |
| Input valid under both schemas | 2/13 | 4/13 |
| Input valid only under the earlier schema | 0/2 | 0/2 |
| Current schema unsupported by the built-in checker | 0/1 | 0/1 |
| New proxy with separately signed current pins | 18/18 | 18/18 |

The two additional calls under `reviewed-text` used an extra space or a final period edit. The proxy served the approved wording. Other shared inputs include tools with changed text or outputs, so aiming for 13/13 would reward unsafe decisions. Blocking a whole changed tool cannot establish that the proxy checks individual arguments. The fresh-pin control exercises reachability only. Keep this synthetic suite separate from the paper's sample.

## Research and measurement · 26 December 2026

The [research roadmap](research/benchmark-roadmap.md) tracks ten priorities alongside the implementation work. Start with an unseen release cohort, independent reruns and a [paired review exercise](../repro/review-benchmark/README.md). Measure whether both the updated tool and an unchanged neighbor work as intended. A diagnostic result alone cannot change an approval.

## Delivery order

### 1. Close stale approvals first · weeks 1–2

- **Review #79 in two parts.** Retest the proxy independently of the two edits to RugSnare's own tool descriptions. Review their changed pins separately. Preserve the existing default and leave the stricter behavior opt-in.
- **Bind the pending decision to what was shown.** Record the upstream, original tool name, discovery scope, reviewed definition and policy revision. After any wait, recheck the complete catalog generation and current authorization immediately before dispatch. If the generation moved, resolve the exact tool again. Never transfer an approval to a different source, target or definition.
- **Prove it at the receiver.** On stdio and HTTP require zero calls under a stale grant after a confirmed change, return hold, revocation or expiry. Require one for an unchanged control, reordered JSON keys and a distinct unaffected tool. Test repeated cursors, page two, overlapping refreshes, reconnects and same names on different servers. Incomplete evidence must neither establish removal nor reopen access. Report a missed refresh separately. The [SudoWall timing case](https://github.com/ABDULMUNAFZ/sudowall/pull/24) is a separate integration test.

### 2. Make denials survive restart · weeks 3–4

- Start with a failing restart test using the same signed pins. Confirm disappearance only from a complete, current list in the same scope. In the proposed persistent mode, store the denial durably before accepting further calls. Cover restart, concurrent writers, interrupted writes, missing or corrupt state and restoration of an older copy.
- Require an explicit operator decision on the current definition to clear this hold. Keep revocation, expired approval, profile and destination restrictions independent. No automatic release on rescan, relisting or client handshake. If state cannot be verified, keep the affected grant closed and explain recovery. Document what needs an independent checkpoint for rollback detection.
- **Exit test.** Zero calls received by the fixture before review, exactly one after a valid new grant, zero under any remaining denial. A different upstream with the same tool name keeps working. Test migration and rollback before enabling persistence for existing installations.

### 3. Reduce unnecessary holds without broadening access · weeks 5–8

Start offline with [impact examples](../repro/client-impact/README.md) and a versioned copy of the input schema the operator approved. Compare the actual arguments against both the approved and current schemas. Classify each side independently. An open object may already allow a newly documented key.

| Observed result | Proposed treatment in the experiment |
| --- | --- |
| Both accept | Consider continuing only if identity, permissions, destination, description and output checks also pass. |
| Only the current schema accepts | Stop before dispatch. Explain which newly accepted field or value requires a fresh decision. |
| Only the approved schema accepts, or neither does | Report incompatibility. Do not retry a write. |
| Unsupported dialect, incomplete evidence or ambiguous identity | Show the reason, preserve quarantine and request review. Never infer compatibility. |

First record what this rule **would** decide alongside the current enforcement. Keep it unable to grant access. Test nested properties, required fields, open and closed objects, enum changes, composition, references and disjoint schemas. Preserve separate checks on words, digits, mixed edits and outputs. A server's read-only hint alone cannot relax policy.

**Promotion test.** In a separate opt-in candidate, keep all five new-only calls and both old-only calls out, preserve the four existing reviewed-text controls and recover at least one additional shared call on an independently verified read-only fixture. Keep every changed word, digit and output control under review. Repeat on held-out release pairs before considering a default change. Any newly forwarded out-of-grant request stops the rollout.

### 4. Make approvals portable and test them externally · weeks 9–12

- Write versioned test vectors for the reviewed definition, source, scope and policy. Keep [PIN-SPEC §3.2](https://github.com/Paraphern/rugsnare/blob/eb14ab2920b413165045b110534ce028bc84d505/docs/PIN-SPEC.md#L231-L260) stable. Its three-field catalog digest excludes outputs and annotations. [Registry digest #37](https://github.com/Paraphern/rugsnare/issues/37) needs a separate exact release capture. Neither digest alone establishes the server's identity.
- Require a second implementation to agree on the vectors, including Unicode, key order, omitted versus explicit defaults, output-only edits and identical names across sources. Keep [protocol work #42](https://github.com/Paraphern/rugsnare/pull/42) separate until both paths pass the same safety controls.
- Start the pilot search in week one. Count one independent team reproducing a real two-version upgrade, recording what changed and deciding whether to upgrade. Keep project-run tests and independent results separate. Use the evidence before proposing a protocol change.

## Release decision

Run the frozen comparison, return and restart cases, full package and platform checks, then repeat the relevant [client matrix](../repro/approval/results-1.8.0/README.md) with temporary credentials. Report counts for received lists, exact tool warnings, withheld calls, requests received, valid calls still denied after explicit review, errors and unknowns. Publish total attempts, completions and interruptions separately. Do not infer backend effects from transport submission. No customer payloads are needed.

For field validation, deduplicate [recorded release pairs](https://github.com/Paraphern/rugsnare/tree/724eb689ffb4a4b358e08bb00a78f080e6992e91/repro/atr727-release-pairs) and separate tuning and evaluation by package. Report coverage and unavailable examples. Keep nullable and enum notation improvements separate from access decisions. Verify returned data against the reviewed output schema without issuing a second call.

If checks fail, retain 1.8.0 and the existing signed approvals. A release needs its own review, migration instructions and a tested recovery path. Never silently remove a denial to make a rollback work.

---

## Earlier milestones and measurements

The following notes preserve the historical 1.7.3 baseline and later development runs. The delivery order above sets current priorities.

Scope: tool-contract integrity, authorization tied to the reviewed contract,
local intervention, verifiable records and cross-host regression tests.
These are RugSnare development proposals, not adopted OpenSSF requirements.
Context: [2027 roadmap discussion](https://github.com/ossf/ai-ml-security/issues/64).

| Workstream | Baseline in 1.7.3 | Next acceptance criteria |
|---|---|---|
| Authorization | Signed pins, quarantined drift; stdio rediscovery after list-change notification | Preserve explicit denied states; prove a stale approval cannot transfer to a changed contract; evaluate optional approval lifetime in a separately reviewed signed format. |
| Intervention | Static disabled list, budgets, fail-closed option | Deny the next call without restart for an exact server/tool or an entire named server, including observe-mode batches. No silent restore in the same process. |
| Evidence | Local events and signed receipt chains | Distinguish blocked requests, transport submission, correlated upstream responses and unknown outcomes. Never claim transport submission proves execution. No argument or result required for control evidence. |
| Cross-client evaluation | [270 rediscovery trials](../repro/approval/results-1.7.3/README.md) | [Completed on three clients](../repro/client-matrix/README.md) with ten trials per condition. Extend to independent host configurations and transports. |
| Multi-agent scope | Server identity from configuration and upstream attribution in snapshots | Bind to trustworthy authenticated agent identity before providing per-agent delegation; test isolation across agents. A self-asserted or server name is not an authenticated agent identity. |
| Provenance | Signed contract baselines, artifact verification | Define portable receipt evidence for tool approval and denial; preserve compatibility and document trust roots. |

### Development increment, based on main b3c42f4

- Emergency tool or server revocation, sticky within the proxy lifetime.
- Local revocation state failures stop tool calls; no new grant mechanism.
- Dispatch and revocation evidence for ordinary calls; transport submission does
  not prove receipt or execution. Signed receipts can protect records after signing.
- Handle stdio scan EPIPE as a failed scan instead of an unhandled process error.

Local validation: Node 24.24.0, complete package test command: 556 passed,
0 failed. The six new revocation tests were also repeated ten times (60/60 passed). Both transport integrations use local synthetic upstreams and assert
actual dispatch counts. No external service was invoked for the new revocation
tests. The 270 real-client trials refer to the prior 1.7.3 release, not this increment.

Release gate: independent CI, platform/Node support and real-client retests,
review of policy state and the audit threat model. No runtime permission extension,
version bump, registry release or claim of OpenSSF adoption in this increment.

Out of scope: VM sandboxing, general IAM, model-weight scanning and system-wide
agent shutdown. These require independent enforcement or integration.

### Second increment: scoped and expiring access

Implemented optional signed-baseline approval expiry, per-launch restrictive
profiles, local HTTP bearer authentication for a profile, and correlated call
outcome evidence. Scope is not self-asserted by an agent. The operator owns
the local profile configuration; it is not a signed inter-agent delegation
protocol. The existing receipt chain signs observations after collection, and
a matching RPC result is not proof of an executed side effect.

Local regression: 561/561 package tests. The combined access/revocation suite
plus the two real RugSnare CLI smoke tests were repeated ten times: 130/130 passed (13 tests per run). The independent CLI smoke fixture is in
[repro/access](../repro/access/README.md).

### Cross-client follow-up on the development branch

The [replay report](../repro/client-matrix/README.md) records 540 valid CLI
sessions on [2e37674](https://github.com/Paraphern/rugsnare/tree/2e37674a8f0cc4b962aba22923993310fd241d03).
The new series covers approval by name, remembered grants, independent proxy
rediscovery and in-session revocation. Each of the 90 revocation cases produced
an explicit proxy denial, and the 90 paired controls reached the mock twice.
Scripted providers exercise the clients' permission interfaces and MCP
transports. The [earlier release data](../repro/approval/results-1.7.3/README.md)
remain separate.

The [resolved-target comparison](../repro/target-binding/README.md) documents a
remaining limitation. With an unchanged tool contract and identical arguments,
the proxy forwarded all ten synthetic requests after an invisible workspace
switch. This remains a limitation when the server chooses its destination
privately.

The [optional target check](target-binding.md) covers an explicit ID honored
by the server and, optionally, a trusted local source for the active context.
It defaults to off. See the [110 local trials](../repro/target-guard/README.md)
and [90 additional client sessions](../repro/target-clients/README.md). Each
of 30 context switches blocked the second call before dispatch. The 30 stable
and 30 reviewed-period controls reached the mock twice. These are separate
from the older 540 sessions. They do not establish how a remote backend
resolves the checked ID.

Before release, review the access policy, evidence model, CI and platform
coverage independently. This report does not change a release or registry.
