# Review the output of the original call

Use `--review-output` with `rugsnare run` to check a successful tool reply against the output schema in the approved pin. The option is off by default. Put it before the command separator.

```sh
rugsnare run --name catalog --mode enforce --review-output -- node server.js
```

This check is advisory. By the time the proxy sees a reply, the server may already have performed a write. The proxy checks the original reply in memory, forwards it through the usual response path, and never calls the server again to test it. If vault redaction replaces a secret, the checker sees the same placeholder as the client. A constraint on a string’s length or exact value may therefore give a different result from a check against the upstream bytes. If you see a warning, check the operation's state before retrying.

## Read the evidence

In `.rugsnare/events.jsonl`, join the `output-review` record with `call-dispatched` and `call-outcome` by `callId`. The output check records identifiers, the reviewed output hash when available, and one status. It records no arguments, result values, property paths or server error messages. Separate argument logging and canary capture options have their own data policies.

| Status | Meaning |
| --- | --- |
| `matched` | The structured value satisfied the reviewed constraints supported by the checker. |
| `mismatch` | The value failed a reviewed constraint. |
| `missing` | The schema was available but the response omitted `structuredContent`. Text content is never parsed as a substitute. |
| `invalid-result` | The JSON-RPC result did not have the expected tool-result envelope. |
| `unsupported` | The checker could not evaluate this schema or value, including unfamiliar dialects, unsupported keywords and resource limits. |
| `no-schema` | The approved tool explicitly had no output schema. |
| `unavailable` | The original pin was absent, unapproved, inconsistent or could not be tied to the dispatched call. |

A complete comparison requires the stored output schema and a consistent output hash. A tool hash alone omits the output schema. The checker uses the approval loaded at launch, even if a later listing advertises another schema. Its conservative subset is shared with the argument checker. A match says nothing about the truth of the returned values or whether an operation actually succeeded.

The observer receives only a correlated successful reply. Tool errors, RPC errors, uncorrelated messages and missing responses retain their ordinary outcome evidence. They produce no output verdict. The proxy uses its existing request correlation limits. In particular, reusing request IDs on a stdio session disables further correlation. An absent review event never establishes a match.

## Reproduce locally

```sh
cd product
node --test test/output-review.test.js
```

The tests use temporary signed pins, in-memory stdio streams and a loopback HTTP server. They count forwarded calls, compare the actual response with the fixture, and check that output review adds no payload values to the event log.
