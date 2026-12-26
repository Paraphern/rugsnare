# Measuring diagnostic coverage on unseen release families

Proposed protocol · 26 December 2026 · [Research roadmap](benchmark-roadmap.md)

Can an offline view of JSON Schema `default` annotations give a determinate result for more release changes on identical examples? A second question asks how often a newly classified example actually demonstrates a difference in acceptance. Answer both questions before considering any product change.

This is a plan for new observations. The open exercise and previous package data remain development material. No new sample, outside registration, independent reviewer or external result is claimed here.

## Freeze the study in four stages

1. **Selection.** An independent steward records the cutoff, ordered roster, publisher and implementation relationships, source permissions, original snapshot identifiers, missing intervals and reasons. Freeze the candidate, generator, canonicalization, validator configuration and analysis code by digest. Deposit the dated plan before seeing outputs.
2. **Screening.** Preserve every slot and reason for exclusion. Resolve contradictory dialect declarations for identical snapshots before assigning overlapping schema fingerprints. Keep the final selection flow with its own dated receipt.
3. **Reference.** Freeze an ordered list of (slot, schema pair, example) identifiers and a separate reference judgment on both original schemas. Leave probe sets empty when generation fails. Keep reference labels and their commitment with the steward. Provide the evaluating team only the identifiers and the permitted input data needed to run their methods.
4. **Submission.** Bind both predictions and their provenance to that same ordered list before revealing the comparison. Preserve the first submission, disclose prior exposure and AI use, label repeats and keep all disagreements. Compare only after verifying all earlier receipts. Hashes alone cannot establish consent, independence or timing.

## Sampling and units

- Use contributed or licensed static metadata only. Exclude all previously reviewed packages, related publishers or implementation families, forks and repackagings. Retain uncertainty in the selection log. Unresolved lineage excludes the family.
- Select one package per independent publisher and family. Use the last release by the cutoff with its immediate predecessor, plus a separate interval from the oldest eligible release where possible. Record both omissions and exclusions. Sort by publisher, family, package, then adjacent before longer.
- A transition is a changed input schema of a same-name tool within a directed release interval. Compare fingerprints of ordered old/new schemas. Exclude intervals with prior overlap or repeated fingerprints inside the interval. Among eligible intervals keep the first in frozen order when fingerprints overlap. Explain any sensitivity to this rule.
- Count unchanged families in the flow. Count empty probe sets in the changed-transition denominator. Target 60 eligible families with changes. Report the number with any examples separately. Show descriptive results for smaller samples. No substitution after seeing outcomes.

## Primary contrast

Evaluate both original definitions and their diagnostic views on exactly the same examples. In the temporary view omit the annotation only at the root and along properties, items and additionalProperties. Preserve a property named `default`. Insert no values. Keep all reviewed bytes, decisions and delivery paths unchanged. Validate every determinate result against the unmodified schemas using the frozen dialect for each side.

A transition is covered if at least one example receives determinate membership results on both sides. Compute the diagnostic coverage proportion minus original coverage within each eligible family. Average those differences with equal family weights. Also pool by transition, then report both estimates by interval and after omitting each family in turn. Use each family once in the combined calculation. Report the strict target of over 95% diagnostic coverage separately for both weights.

## Secondary evidence and stopping conditions

- Report shared, old-only, new-only and rejected-by-both examples. Distinguish an empty generator, unsupported syntax and unresolved decisions. For each newly covered transition distinguish shared evidence alone, shared plus one-sided evidence, only one-sided evidence and only rejection on both sides. Preserve both directions even when they co-occur.
- A determinate result can be wrong. Record probe-level losses, reversals, unresolved reference labels and disagreements even when another example covers the same transition. Disclose how many families contribute the gain and whether removing any one eliminates it.
- Seek positive change under both weights, no lost or reversed determinate answers, no unresolved validator disagreement, and identical reviewed definitions, approvals and receipts. Stop promotion on unexpected delivery. Keep unresolved observations visible. Even a fully passing panel requires separate review. No diagnostic result changes authorization.

Prepared with AI assistance. The protocol is open to review before recruitment. Any change to frozen inputs or hypotheses must be recorded and evaluated separately.
