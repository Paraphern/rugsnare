# Review an MCP update with four client examples

From the repository root, run this offline check with Node 18 or later.

```sh
node product/src/cli.js impact repro/client-impact/{reviewed,candidate,examples}.json
```

The example uses Bash brace expansion. On other shells, pass the three file paths separately in the same order. No install, server, credentials or network access required.

| Example | Reviewed schema | Candidate schema | Meaning |
| --- | --- | --- | --- |
| existing-writer | accepts | rejects | An existing request lacks the newly required approval_code. |
| updated-writer | accepts | accepts | This request works against both input schemas. |
| strict-reader | rejects | accepts | The candidate permits queued. A reader enforcing the reviewed output schema would reject it. |
| existing-response | accepts | accepts | Both response schemas permit updated. |

The expected exit code is 1. To get a clean control, use reviewed.json twice and only existing-writer and existing-response as examples.

## Run a team pilot

1. Save complete tools/list results for one reviewed and one candidate build of the same server under the same client configuration. Combine every page and retain the tools array. Record both versions and the invocation names. Behind a gateway, check the source route before attributing a result to an upstream server.
2. Copy examples.json and replace its entries with representative synthetic requests or expected structured responses. Give each a unique, publishable ID. The report emits IDs and public tool names and omits payloads.
3. Attach the JSON report and the normal RugSnare diff to the review. Select a reviewer for each breaking example. Inspect unknown results manually. Release acceptance requires an independently repeated run and agreement on the action for each finding.

An input breaks when the old contract accepts it and the new one rejects it or removes its public tool name. A response demonstrates a risk for a strict reader when only the new contract permits it. The check reasons about declared schemas. It does not call tools, verify actual responses, authenticate snapshots or infer what a client validates in production.

The evaluator handles simple types, properties, required keys, additionalProperties, homogeneous array items, enum and const. Unsupported constraints encountered during evaluation (including references and combinators) yield unknown. Exit 0 means every supplied example is compatible, 1 means at least one breaks, and 2 means invalid input or unresolved examples without a demonstrated break. Inspect every result even on exit 1.

Synthetic scenario derived from the [Denkeeper #583 pilot](https://github.com/Temikus/denkeeper/issues/583).

## Generate offline checks for an unfamiliar server

```sh
node product/src/cli.js impact generate repro/client-impact/reviewed.json > requests.json
node product/src/cli.js impact repro/client-impact/reviewed.json repro/client-impact/candidate.json requests.json
node product/src/cli.js impact generate-responses repro/client-impact/candidate.json > responses.json
node product/src/cli.js impact repro/client-impact/reviewed.json repro/client-impact/candidate.json responses.json
```

Generate requests from the reviewed build and potential structured responses from the candidate. A strict old reader may reject a newly permitted response. Generated files contain synthetic data and may include constants declared in the schema. Generation samples nested objects, array items and simple conditional branches (up to 32 enum values and 128 accepted examples per tool). It tries null, omission, type representatives, numeric boundaries and short string-length boundaries. A tool without an accepted witness is listed on stderr and generation exits 2. Nested generation is bounded to eight levels, 512 schema visits per tool and array lengths through 16. Add representative combinations and business-specific examples yourself. Neither a generated example nor a passing sample set proves universal compatibility.

Impact checks numeric bounds, Unicode string lengths, array lengths, nullable type unions and if/then/else within its supported schema subset. A default is an annotation; its runtime application requires an observed result.

## Find possible renamed tools

```sh
node product/src/cli.js impact migrations reviewed.json candidate.json
```

Compare complete snapshots of the same upstream service. For each disappeared public name, the report lists possible new names and the evidence (route identity, normalized name, description or named parameters). An empty list means no candidate. Ambiguous lists are retained for review. A local third file such as `[{"from":"find_user","to":"search_users"}]` supplies operator mappings for that version pair. Mappings cannot cross known source-server boundaries. Pass a fourth file of client examples after the mapping file (use an empty array of pairs for automatic matching only) to check those examples against each proposed replacement. Matching describes the contract and never transfers an approval.

## Check values on an existing canary replay

Save a local expectations file, for example:

```json
[
  {"id":"page-count","tool":"get_page","arguments":{"id":"fixture"},"path":"/structuredContent/count","equals":3},
  {"id":"same-owner","tool":"get_page","arguments":{"id":"fixture"},"path":"/structuredContent/owner","equalsPath":"/structuredContent/createdBy"},
  {"id":"link-origin","tool":"get_page","arguments":{"id":"fixture"},"path":"/structuredContent/url","origin":"https://docs.example.org"}
]
```

Run `rugsnare canary replay --name staging --expectations expectations.json --json` against your configured test server and recorded fixture. Paths are JSON Pointers relative to the MCP result. Exact equality supports JSON values including arrays in order. A numeric equals rule may specify a nonnegative absolute tolerance. Rules select already recorded calls by tool and exact arguments. They never add calls or broaden replay permissions. The old successful response must satisfy the expectation. A violated expectation on a candidate yields exit 1. An unmatched rule, skipped call, or unusable baseline yields incomplete and exit 2 unless another check has already failed. The expectation report includes IDs and status without result values. The test owner supplies stable fixture state for both versions.

## Inspect coverage before trusting the report

Run `rugsnare impact coverage reviewed.json requests.json` or `rugsnare impact coverage candidate.json responses.json`. Use an empty JSON array to inventory untested paths. Input and output have separate rows. An observation counts an accepted example at a declared path (each array item counts separately). The report lists absent observations, missing enum values, unexercised inclusive boundaries, untested conditional outcomes and unsupported keywords on visited property/item schemas. Excluded examples appear by ID. Values stay local and are omitted from this report. Empty gaps only describe these metrics. Business meaning, runtime behavior, and unlisted combinations still need separate evidence. Coverage is an informational command.

Migration results now include candidate field paths for a retained tool or a proposed replacement. For example, `/properties/userId` can match `/properties/user/properties/id`. Evidence comes from normalized paths, leaf names or descriptions. Multiple suggestions can coexist. A path match does not rewrite a payload or establish equivalent values.
