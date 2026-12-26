# Research roadmap for MCP upgrade decisions

26 December 2026 · Working plan for [RugSnare](https://github.com/Paraphern/rugsnare) · [Runtime roadmap](../runtime-access-roadmap.md)

An existing call still works with the new schema. Can the operator rely on the original approval? Can a different tool on the same server continue? How long does review take? These questions need separate observations. The first [offline benchmark](../../repro/review-benchmark/README.md) compares six simple rules on 96 before/after pairs. It requires no accounts or dependencies beyond Node.js.

The ordering below reflects research priorities. Numeric targets guide sampling and review. They carry no release commitment, institutional endorsement or claim of adoption. Keep the stable workflow unchanged while the experiments run.

## 1. Reserve new release families for evaluation

- [ ] Before seeing outcomes, freeze the protocol, cutoff, source order, candidate, generator, validator settings, exclusions and plan digest with a separate steward. Record a dated receipt and track deviations.
- [ ] Seek at least 60 new independent implementation families with eligible changes. Use only licensed or volunteered static metadata. Exclude all 33 previously examined packages, their publishers' related families, forks, repackagings and duplicated ordered schema pairs. Record uncertainty about related projects and remove them from the primary comparison.
- [ ] Choose one representative package per publisher and family. When possible, compare the last eligible release with its predecessor and with the oldest eligible release. Keep both intervals separate. Record families with no changes, unusable inputs and missing dialects in the selection flow. Preserve empty example sets in coverage denominators.
- [ ] Measure the mean within-family change in coverage with equal family weights. Also report transition weighting, both directions of incompatibility, unknowns, exclusions and results after leaving out each family in turn. Use a fresh cohort for each revised hypothesis.

The longer-term archive targets are 3,000 snapshots, 15,000 input contract changes and 250,000 example checks. These are workload counts. Repeated examples, related releases and dialect variants cannot provide independent observations.

## 2. Establish independent replication

- [ ] Obtain three to five outside assessments with explicit participation. Separate a rerun of an exact candidate, a separate implementation of the written policy and an evaluation on a new authorized collection.
- [ ] Freeze submissions before scoring. Record previous exposure, commands, versions, AI assistance, input provenance, deviations, failures and disagreements. Reconcile discrepancies without replacing first results. Release only authorized aggregates.
- [ ] Start with the [existing shared cases](https://github.com/Paraphern/rugsnare/tree/80d999a64b2827f06579834938ca8e13e27e2ba3/repro/approval/shared-cases) and the [working group discussion](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7953584042). Distinguish recounting a trace, executing a case and reproducing a product study.

## 3. Build a reusable comparative benchmark

- [x] Provide a small [public exercise and scorer](../../repro/review-benchmark/README.md) covering tool and catalog scope, wording, output and input changes. Retain the unchanged control and an unaffected neighbor.
- [ ] Compare textual and structural checks, request compatibility, fixed definitions, both quarantine scopes, versioned product builds and volunteer implementations on common inputs. Keep product runs separate from simplified decision rules.
- [ ] Require both sides of each pair to be correct. Publish mistakes in both directions, missing observations, runtime and review effort. Use identical input budgets and count generation cost separately. Promote to benchmark 1.0 only after independent reruns and a documented review of disagreements.

## 4. Improve JSON Schema diagnostics

- [ ] Test the default-annotation experiment first on previously unseen families. Freeze the same examples in both arms. Track the fraction of changes with at least one determinate two-sided result, with a research target above 95%. Count differences by direction separately.
- [ ] Evaluate other annotations, nullable representations, anyOf, oneOf, allOf, local references and definitions, format, patterns, property names and dialects in separate experiments. Distinguish an empty generator from unsupported validation. Retain inconclusive results.
- [ ] Validate determinate answers against the unmodified originals. Require gains under both weighting schemes, no lost or reversed determinate answers, no unresolved validator disagreements, and identical reviewed definitions, approvals and receipts. Check examples shared by both versions as well as examples accepted by just one. Never grant permission from a diagnostic copy.

## 5. Follow the call to the receiver

- [ ] Record seven facts independently for the same call. Capture the contract change, request compatibility, approval applicability, receipt count, executed fixture handler, reply check and recovery after review.
- [ ] Use local inert fixtures or expressly authorized test integrations. Keep a handler marker independent of the client response. Report a missed refresh, no send, explicit denial, unknown delivery and duplicate receipt separately. Stop promotion on any unexpected delivery.

## 6. Measure review work with operators

- [ ] Start with five teams and two ordinary upgrades per team, then reassess expansion to 20 teams through the [existing voluntary pilot](https://github.com/Paraphern/rugsnare/issues/62). Participation, completed checks and independent repeats have separate counts.
- [ ] Compare normal review and assisted review on matched cases, reversing the order on the second upgrade. Hold enforcement fixed. Record decisions, time spent reviewing, repeated approvals, unnecessary holds, unchanged tool availability, operator comprehension and time from fresh approval to one confirmed receipt. Keep failures and incomplete records.
- [ ] Keep source data local. Obtain separate permission for aggregate reporting. Respect withdrawal and record sponsorship. Do not infer demand for a commercial service from participation.

## 7. Label the strength of evidence

Use the following labels for each individual claim. A claim can carry several labels. A change in execution can occur without a detectable contract change.

| Label | Required observation |
| --- | --- |
| E0 | Unverified report |
| E1 | Documented difference between identified contract versions |
| E2 | Reproducible difference in acceptance of a specific example |
| E3 | Recorded change in applicability of a previous approval |
| E4 | Controlled run with independent evidence that a different handler executed |
| E5 | A separate team reproduces the specified observation and reconciles discrepancies |

- [ ] Record the underlying claim and previous evidence alongside E5. Keep incident confirmation and intent separate. Never infer either from a score.

## 8. Exercise the complete lifecycle

- [ ] Extend the recovery panel toward 1,000 distinct histories. Cover new processes, restored sessions, concurrent clients, incomplete updates, reconnects, rollback, transport changes, repeated delivery, long-lived approvals and large catalogs.
- [ ] Include expected availability for a stable neighbor, old and new permissions and a receiver check at each step. Report the scope of each test and separate process restarts from machine restarts.

## 9. Validate multilingual judgments

- [ ] Begin with 100 independently authored examples per language for ten languages. Vary tool names, descriptions and context separately. Obtain two independent fluent readers per language, with a way to abstain.
- [ ] Report agreement, uncertainty, missing answers and adjudication. Keep original labels. Extend to 40 languages only after resolving ambiguities. A warning frequency cannot establish language comprehension.

## 10. Preserve results across releases

- [ ] Maintain versioned experiment, source and license registers, repeatable commands, JSON and CSV results, negative findings and per-release comparisons. Record attribution and reuse terms. Write original cases and implementations.
- [ ] Automate offline replay with pinned inputs. Separate diagnostics from any change in runtime policy. Archive redistributable reports with stable identifiers such as a DOI after rights and reproducibility review.

Review capacity initially favors independent data and replication (35%), methodology (25%), product trials and operator studies (20%), comparisons (15%) and reporting (5%). Revisit the allocation after the first independent results. This plan and the small benchmark were prepared with AI assistance.
