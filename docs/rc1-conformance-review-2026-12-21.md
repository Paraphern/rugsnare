# RC1 conformance and release acceptance review

Date: 21 December 2026  
Reviewed revision: `19204c2810ec69cb3bbd8e848d1a08359925fb15`  
Stable version remains 1.8.0. This review concerns [RugSnare](https://github.com/Paraphern/rugsnare) and the [OpenSSF 2027 roadmap discussion](https://github.com/ossf/ai-ml-security/issues/64). The discussion is not an adopted standard or endorsement.

## Coverage and remaining work

| Proposed principle | Existing evidence at reviewed revision | Release disposition |
| --- | --- | --- |
| Positive as well as negative controls | [Candidate client and field checks](../repro/validation-19/README.md) report 60/60 key-order controls per route, 90/90 paired retained-permission controls, and 120/120 stable/reviewed destination controls. [Approval-scope comparison](../repro/approval-scope/README.md) reports 18/18 positive controls per mode and transport. These are separate study populations; do not aggregate. | Already represented. Retain the controls and require independent confirmation on the release artifact. |
| Evidence bound to current policy | The [portable approval comparison](../repro/approval-binding/README.md) includes policy revision. Its digest is evidence of equality only. The runtime [access policy](runtime-access-roadmap.md) is a separate mechanism. | Partial: do not describe the portable digest as a runtime authorization control. Review whether deployment policy versioning requires a separate, backwards-compatible design. |
| Evidence separate from execution permission | Portable comparison, local access controls, and correlated call outcomes have distinct meanings. The [operator guide](1.9.0-rc.1.md) explicitly limits the scope of each. | Preserve separation. Do not infer consent or external execution from digest equality, a receipt, or transport submission. |
| Independent verification | The Node and Python comparison implementations are separate, but both originate from this project. The [operator guide](1.9.0-rc.1.md) requires an independent operator for release. | Not externally verified. Do not label internal agreement independent third-party assessment. |

## Acceptance and reporting criteria

- Record the exact reviewed artifact, applicable policy, test owner, scope, and evidence source.
- For each authorized control, report whether the intended operation completed in an inert test environment and whether the caller received the expected outcome.
- For each rejected control, report the decision and the user-visible reason. Keep missing or unobserved evidence unresolved; do not count it as a pass.
- Report evidence verification separately from authorization, and observed submission separately from confirmed execution.
- Distinguish project-generated evidence from an independently operated assessment. Preserve the existing release gate and migration/rollback documentation.
- A release candidate is not eligible for stable promotion solely because all internal checks pass.

## Related contributions and January review

| Contribution | Scope and evidence available in the discussion | Implication for this release |
| --- | --- | --- |
| [Agent Role Contracts](https://github.com/suirindo/agent-role-contracts) | Declaration, review and candidate binding; its README explicitly distinguishes declaration checks from runtime authority. Its [January contribution](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7915588308) proposes paired positive and negative controls. The initial fixture runs and the proposed matrix are distinct evidence. | Complementary; retain successful authorized controls and record independent review separately. Do not duplicate its CI declaration subsystem. |
| [Homo Universalis contribution](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7912008256) | The author reports offline Python reference checks for catalog integrity and two self-tested fixture sets. No independent reproduction or equivalent client-integration evidence is established by that comment. | Compare the documented scope, not the numerical scores of dissimilar studies. The portable comparison already covers annotations and policy revision; no format change or additional runtime dependency is justified by the claims alone. |
| [RugSnare](https://github.com/Paraphern/rugsnare) | The [original proposal](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7806437552) and [published findings](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7862278810) establish the traceable contribution. Existing evidence is project-generated and scoped; it does not establish independent RC1 deployment validation. | [Request for attribution and independent review](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7918688753) submitted. Await feedback and record it against the exact artifact and scope before stable promotion. |

A shared methodology need not prescribe a single digest format, implementation or product. Prioritize transparent evidence, independent assessment, successful authorized controls, and understandable explanations of non-allow decisions. A missing independent result is a release gate, not evidence that a different project is inferior. No competitor code was executed for this review.

## Decision

No runtime feature duplication or permission expansion is justified by this comparison. Avoid modifying the signed format or default behavioral policy during this RC without a separate design and migration review. Add the above criteria to release review and seek independent assessment of the exact artifact. No new test runs or external verification were performed for this document. The counts come from the cited project reports; the review does not certify their reproducibility.

AI assisted with the review and draft.

## 1.9 roadmap for low-impact changes

Added 22 December 2026 for the next 1.9 iteration. This is a work plan for [RugSnare](https://github.com/Paraphern/rugsnare). It leaves the RC1 findings above intact. It does not change the default policy, approve a release or claim adoption by OpenSSF.

**Goal.** Keep an authorized operation working when only presentation or an unrelated tool changes. A diagnostic must explain what changed without taking away access or granting new access. Compare each new check with the same signed baseline, scope, operator settings and requests with that check disabled.

### 1. Agree on outcomes before implementation

| Test input | Required outcome |
| --- | --- |
| Identical definition, or only JSON object keys reordered (05) | Deliver the authorized control exactly once. No new approval, warning or failing CI status for ordering alone. Preserve array order. |
| Only repeated spaces between words or one final period in eligible plain prose | Target for ordinary use in 1.9 is uninterrupted delivery using the previously approved wording. Record the edit in the diff. RC1 requires opt-in `reviewed-text` and still holds in strict mode. Test the narrow [eligibility rules](../product/src/presentation.js) before proposing a default change. Preserve explicit strict mode. |
| Only the description of `search_flights` changes while the client calls unchanged `get_booking` | After a complete verified refresh, deliver the approved booking call once. Check that the changed search tool remains held separately. Repeat with the roles reversed. Never reuse a stale catalog while refresh is pending. |
| Only a new advisory fires on an otherwise authorized control | Explain the signal once per distinct observation. No new quarantine, prompt, failed CI job, retry or change to signed pins. A pre-existing denial still wins. |
| An added sentence changes the approved wording (01), a required field changes (02), a response contract changes or a cosmetic edit accompanies a material change | Keep the affected operation under existing review in enforce mode. A compatible sample, a low score or a read-only hint cannot grant permission. Check that an unrelated authorized control still works. |
| Unknown identity, incomplete discovery, revoked or expired authorization, changed trusted destination or a held returning tool | Preserve the applicable existing restriction. Record the reason independently of advisory output. Never clear a hold by restarting a diagnostic or rebuilding a report. |

For a new class of potentially harmless edits, first label examples independently and run a comparison without changing decisions. A formatting exception must keep the approved text visible and verify every other relevant field. Keep durable holds separate from substitution modes as described in the [RC1 guide](1.9.0-rc.1.md). A default change requires a separate compatibility and migration review. Record unresolved cases as such.

### 2. Build five increments in order

Start with local fixtures and report-only checks. [Cheliot's demonstration](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7959735999) provides context for the comparison. The following acceptance criteria belong to this project.

| Order | Work | Pair each finding with a benign control |
| --- | --- | --- |
| 1 | Compare similar tool names across sources. Keep the original name and source for dispatch. | A confusing pair across two servers versus distinct names and ordinary localized names. Never merge identities by normalized spelling. |
| 2 | Flag a conflict between a declared read-only hint and the stated action. | A delete operation marked read-only versus a read-only listing of deleted items. Treat a new required field as a compatibility change. Increased permissions require separate evidence. |
| 3 | Report a lower declared version for the same verified server identity. | A lower version versus an ordinary upgrade and an intentional rollback. Keep missing or incomparable versions unknown. Handle independent checkpoint failures under the existing policy. |
| 4 | Inspect nested schema fields and descriptions for unexpected Unicode formatting. | Compare an unexpected direction override with ordinary localized text. Report the field path. Include legitimate multilingual text, right-to-left scripts, combining marks and emoji in the benign set. Never rewrite the contract. |
| 5 | Produce a verifiable aggregate report from existing evidence. | Reconcile totals with individual records and detect an edited report. Separate advisories, holds, dispatches and unknowns. Exclude payloads and private identifiers. Report generation cannot authorize a call. |

### 3. Measure before promotion

- [ ] Freeze the [shared 01, 02 and 05 inputs](https://github.com/Paraphern/rugsnare/tree/80d999a64b2827f06579834938ca8e13e27e2ba3/repro/approval/shared-cases) and add a separate sibling-only control. Preserve the published cases and their attribution. Require a successful first call. For 02, record any first-call denial by `deny-session-object` as a policy result. It cannot count as a successful second-call test. Keep an isolated contract-only fixture separate from the default-policy run.
- [ ] For stdio and HTTP, compare the same eligible cases with diagnostics off and on. Count caller attempts, explicit denials, second receipts at the inert receiver and missing attempts separately. Check the CI exit status and approval state too. A missing attempt cannot establish a denial.
- [ ] Require zero extra denials, prompts or CI failures from advisory checks, zero duplicate deliveries and zero out-of-scope deliveries. Every authorized positive control must arrive once. Report benign warnings by rule and language, including the denominator. Review each warning on a labeled benign example before enabling a rule by default.
- [ ] Recheck the [field replay](../repro/validation-19/receiver.md) and a held-out set. Report newly recovered authorized calls and regressions separately. The 1,125 previously held shared examples per mode need individual review before any change in treatment.
- [ ] Preserve the [independent operator upgrade and rollback requirement](1.9.0-rc.1.md#before-a-stable-release). Keep the 1.8.0 release and RC1 artifacts unchanged.
