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
