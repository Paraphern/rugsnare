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

## Decision

No runtime feature duplication or permission expansion is justified by this comparison. Avoid modifying the signed format or default behavioral policy during this RC without a separate design and migration review. Add the above criteria to release review and seek independent assessment of the exact artifact. No new test runs or external verification were performed for this document. The counts come from the cited project reports; the review does not certify their reproducibility.

AI assisted with the review and draft.
