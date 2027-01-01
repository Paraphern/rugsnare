# When can two identical observations require different decisions?

Consider a request for `caption`. The catalog still shows the same definition for it. Another tool changes materially. The request keeps its approval under tool scope and requires review under catalog scope. A reviewer who knows the entire catalog but lacks the scope sees the same facts in both cases. One of those two decisions must be wrong if the reviewer always chooses a side.

## What was measured

We applied seven restrictions on available information to the [open exercise](README.md). Each row is judged on its own. Give every row that looks identical under a restriction the same answer. Ignore JSON object key order. Never use row IDs, input order, pair history, external memory or random choices. The first panel contains the 96 post-refresh rows. The [full table](views.json) also evaluates the 192 rows together, with stage hidden. These are row counts, distinct from the original paired scores.

| Information available after refresh | Distinct observations | Conflicting groups | Fewest errors with a forced answer | Fewest abstentions for zero errors |
| --- | ---: | ---: | ---: | ---: |
| Arguments, acceptance on both sides, role and both policy settings | 8 | 8 | 20 | 96 |
| Both definitions of the selected tool, arguments, role and policy | 48 | 4 | 8 | 28 |
| Same plus a bit reporting any catalog change | 56 | 2 | 2 | 18 |
| Full row except scope | 44 | 18 | 18 | 36 |
| Full row except wording policy | 44 | 2 | 2 | 4 |
| Full row except selected role | 44 | 20 | 20 | 40 |
| Both catalogs, arguments, role and both policy settings | 88 | 0 | 0 | 0 |

For a group with K keeps and R reviews, a single forced answer makes at least min(K, R) mistakes. Choosing the majority attains that count. To guarantee zero wrong answers on this panel, abstain on every row in each mixed group. Summing K + R over those groups gives the last column. A zero-error strategy that abstains on every row has no coverage. The JSON also reports the cost of avoiding each direction of mistake when every row needs an answer, and gives concrete conflicting pairs.

The single change bit still groups a period edit with a material edit to a neighbor. It cannot tell when a catalog-wide hold applies. Missing scope conflates 18 pairs of conflicting post-refresh observations, while missing wording conflates two. The counts apply to these constructed cases and the published policy. They describe the best possible in-sample lookup table for each specified view. They provide no field error estimate, causal ranking of features or measurement of product performance. The controls reuse twelve catalog edits.

## Reproduce the calculation

Use Node 24 and Python 3.12 with their standard libraries from this directory. The original Node exercise still runs by itself. The supplemental check rebuilds the exact inputs, derives labels from their contents, checks all 192 against the original scorer and compares both panels. The tests enumerate every assignment of keep, review and unknown to the eight acceptance groups.

```sh
node bench.mjs --test
python3 -B views.py --check
python3 -B test_views.py
```

## Run the open exercise with a separate implementation

1. Agree on participation, permitted reporting and a private return route. Record previous exposure. Export all 192 rows. Give a participant the exported file and [instructions](PARTICIPANT.md) alone. The export keeps original object key order for textual comparisons and removes descriptive IDs. Identifiers are reproducible from public data. A participant can recover the mapping. This exercise cannot provide a blinded or previously unseen sample.
2. Keep the original answer bytes and method log in private storage. Run `freeze` before scoring. It checks the response shape, every ID and the log's presence. The digest covers the export, answer file, method log, generator and both Python programs. Preserve a dated copy of that digest with a separate custodian. Check the contents of the method log manually. A local digest cannot establish authorship, timing, independence or consent.
3. At comparison time use the previously deposited digest. Every participant row is restored to the original ID and scored with the Node program. The report lists each disagreement or abstention. Preserve each initial result. Keep reruns under separate commitments referencing the initial digest. For each disagreement, log the initial labels, suspected cause, evidence, reviewer conclusion and unresolved questions. Report only authorized aggregates. Keep failures and non-responses in the study log.

```sh
python3 -B replicate.py export > /private/inputs.jsonl
python3 -B replicate.py freeze /private/answers.jsonl /private/method.txt
# Retrieve PRIOR from the dated record before comparison.
python3 -B replicate.py compare /private/answers.jsonl /private/method.txt "$PRIOR" > /private/assessment.json
```

The exercise measures agreement with an explicit rule. No independent prediction is claimed by this calculation. A product run, a trace recount and an assessment on new licensed data require separate evidence. Materials prepared with AI assistance.
