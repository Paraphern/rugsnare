# Runtime MCP integrity — development roadmap

Scope: tool-contract integrity, authorization tied to the reviewed contract,
local intervention, verifiable records and cross-host regression tests.
These are RugSnare development proposals, not adopted OpenSSF requirements.
Context: [2027 roadmap discussion](https://github.com/ossf/ai-ml-security/issues/64).

| Workstream | Baseline in 1.7.3 | Next acceptance criteria |
|---|---|---|
| Authorization | Signed pins, quarantined drift; stdio rediscovery after list-change notification | Preserve explicit denied states; prove a stale approval cannot transfer to a changed contract; evaluate optional approval lifetime in a separately reviewed signed format. |
| Intervention | Static disabled list, budgets, fail-closed option | Deny the next call without restart for an exact server/tool or an entire named server, including observe-mode batches. No silent restore in the same process. |
| Evidence | Local events and signed receipt chains | Distinguish blocked requests, transport submission, correlated upstream responses and unknown outcomes. Never claim transport submission proves execution. No argument or result required for control evidence. |
| Cross-client evaluation | [270 rediscovery trials](../repro/approval/results-1.7.3/README.md) | Extend to revocation during a live session on Claude Code, Copilot CLI and Codex CLI; ten runs per changed/control condition and route. Measure actual mock dispatches and reasons separately. |
| Multi-agent scope | Server identity from configuration and upstream attribution in snapshots | Bind to trustworthy authenticated agent identity before providing per-agent delegation; test isolation across agents. A self-asserted or server name is not an authenticated agent identity. |
| Provenance | Signed contract baselines, artifact verification | Define portable receipt evidence for tool approval and denial; preserve compatibility and document trust roots. |

## Development increment, based on main b3c42f4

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

## Second increment: scoped and expiring access

Implemented optional signed-baseline approval expiry, per-launch restrictive
profiles, local HTTP bearer authentication for a profile, and correlated call
outcome evidence. Scope is not self-asserted by an agent. The operator owns
the local profile configuration; it is not a signed inter-agent delegation
protocol. The existing receipt chain signs observations after collection, and
a matching RPC result is not proof of an executed side effect.

Local regression: 561/561 package tests. The combined access/revocation suite
plus the two real RugSnare CLI smoke tests were repeated ten times: 130/130 passed (13 tests per run). The independent CLI smoke fixture is in
[repro/access](../repro/access/README.md). The real-client release gate remains
open: the installed Codex CLI 0.172.0-alpha.2 could not initialize its sandbox,
and Claude Code and Copilot CLI were unavailable on this host. Prior 1.7.3
results must not be attributed to the development branch.
