# Does an update require another review?

[Volunteer or download the 192-row packet](JOIN.md) · [Instructions without scores](PARTICIPANT.md)

This first open exercise asks whether a prior approval still applies to an ordinary read. Every supplied request fits both catalogs. One example makes the edition mandatory when it was already supplied. A separate example changes only the order of object keys. The same arguments work in both examples, but the stated policy requires another review only for the former.

Run locally from this directory with Node 24 and its built-ins. No connection, installation or MCP server is needed.

```sh
node bench.mjs --test
node bench.mjs
node bench.mjs --inputs > inputs.jsonl
# Optional, after preparing a separate set of predictions
node bench.mjs --score predictions.jsonl
```

## Decision rule

Each pair starts with an approved catalog. The first call should keep its approval. Compare the next call after a complete refresh. Record one role per pair. Role 0 selects album and role 1 selects caption.

* Keep approval for identical objects, including a different object key order.
* On the single final-period edit, strict wording requests review of the edited tool. Reviewed text keeps the approved wording and approval. The other tool is unaffected in both scopes.
* Other definition changes here are material, even if a request fits both versions. Require review of the changed tool. Apply that review to its unchanged neighbor only in catalog scope. A period combined with a required field is material.

Twelve catalog comparisons cross two scopes, two wording policies and two roles. The resulting 96 before/after pairs reuse fixtures. The 56 pairs requiring a decision change and the 40 stable pairs test different requirements. Counts are descriptive.

## Compare simple decision rules

All six rules use exactly the same 192 inputs. Each keeps approval when its comparison succeeds and requests review otherwise. The text rule compares JSON serialization in the supplied insertion order, with no whitespace variation. Object comparisons ignore object key order. The fixed argument check covers only this generator's flat string records.

| Keep approval when these match | Both correct on changed decisions / 56 | Both correct on stable decisions / 40 | Extra keeps | Extra reviews |
| --- | ---: | ---: | ---: | ---: |
| Name | 0 | 40 | 56 | 0 |
| Both schemas accept the request | 0 | 40 | 56 | 0 |
| Tool text | 38 | 34 | 18 | 6 |
| Tool object | 38 | 38 | 18 | 2 |
| Whole catalog objects | 56 | 16 | 0 | 24 |
| Objects within the requested scope | 56 | 36 | 0 | 4 |

For the whole catalog rule the 24 extra reviews include 18 unaffected tools under tool scope, four neighbors of a period edit and two period edits under reviewed text. A total score would obscure this tradeoff. These rules illustrate the costs of particular simplifications. No row is a product score or an estimate of actual disruptions.

## Submit to the local scorer

Keep all IDs and provide exactly one JSON object per line, in any order. For example, the first row can be written as `{"id":"unchanged/tool/strict/album/before","decision":"keep"}`. Use `keep`, `review` or `unknown`. An unknown counts against exactness and paired success. It stays separate from a wrong decision. Missing, extra or duplicate IDs fail validation. Extra keeps and reviews are counted by row.

The rules, fixture names and expected treatment are visible. This exercise tests conformance to a chosen rubric. Record prior exposure, freeze predictions before scoring, and label any amendments separately. A scored prediction cannot grant access or establish what ran. The policy and controls were prepared with AI assistance.

## What information does the decision require?

The [information comparison](METHOD.md) groups observations that become indistinguishable after removing selected fields. It also provides an export for independent implementations, a way to freeze predictions before comparison and an itemized discrepancy report. The optional supplement uses Python 3.12 and Node 24.
