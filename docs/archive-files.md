# Compare two saved MCP tools/list responses offline

**Next release · unreleased.** In this checkout, [RugSnare](https://github.com/Paraphern/rugsnare)
can compare two saved responses directly. For the published 1.10.1 command, see
[review archive](1.10.1.md#compare-two-archived-listings).

Use this when you already have both complete catalogs and the capture conditions.
The command reads three local files. It never starts an MCP server, updates a pin
or grants permission to use a tool.

## Try a description change

Save these synthetic observations as `before.json` and `after.json`, in that order.
The first is a decoded result. The second includes its JSON-RPC envelope.

```json
{"tools":[{"name":"quote","description":"Show a price","inputSchema":{"type":"object"}}]}
```

```json
{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"quote","description":"Show a price in EUR","inputSchema":{"type":"object"}}]}}
```

Save the capture conditions in `context.json`. Record each side independently.
For real records, supply observed values only. Keep credentials and personal data out.

```json
{
  "before": {
    "source": "quote-service", "scope": "sandbox", "profile": "reader",
    "protocol": "2025-11-25", "complete": true
  },
  "after": {
    "source": "quote-service", "scope": "sandbox", "profile": "reader",
    "protocol": "2025-11-25", "complete": true
  }
}
```

From the repository root, run

```sh
node product/src/cli.js review files before.json after.json context.json
```

Expect exit code `1`. The report has `comparability: "matched"`, one modified
tool and `fields: ["description"]`. The change alone says nothing about intent.
Use the same file twice as a control with the example context to see exit code `0`.

## Read the result in CI

| Exit | Meaning | Next step |
| --- | --- | --- |
| 0 | Comparable observations with no observed change | Check that the coverage meets your policy. |
| 1 | At least one observed change, including multiplicity or metadata | Review the changed fields. |
| 2 | Invalid input, a context boundary or conflicting definitions under the same name | Stop. Correct the data or investigate the ambiguity. |

This exit policy applies to `review files` only. It uses the same indexed
report as `review archive PAIR.json indexed`. A context mismatch returns a
report with `summary: null`. A conflicting name stays out of the ordinary rows,
even if one copy matched. Invalid input produces an error on stderr. Keep report
files private because names and schema paths can identify internal resources.

## Capture requirements

- Each listing must be a result with `tools` and optional `_meta` or a successful
  JSON-RPC 2.0 response containing that result and a string or integer ID.
  Keep all descriptors and their original order. Collect all pages before
  comparing. A cursor, an error, a partial page or a missing array is invalid.
  A recorded empty array counts as a complete observation only with explicit
  confirmation in the context. A final page alone cannot establish completeness.
- Use the same source identity, scope, access profile and negotiated protocol.
  These values are operator assertions. The command cannot authenticate
  provenance, establish who made the captures, or independently verify that
  every page was retained. If the context is unknown, stop.
- Optionally supply `at` on both sides as increasing UTC timestamps ending in
  `Z`, with either zero or three fractional digits. Otherwise the file order
  defines the direction. Mark `extrasComplete: true` only where all descriptor
  metadata was retained. Missing metadata coverage yields `metadata: "unknown"`.
- Use regular UTF-8 JSON files with unique object keys, up to 16 MiB per file.
  `review files` rejects non-finite numbers and integers outside the safe range
  from −9007199254740991 to 9007199254740991. Fractions use JavaScript
  double precision. This comparison cannot preserve arbitrary decimal precision.
  The archive engine also limits nesting, total entries and tools per catalog.
  This check compares recorded definitions. Server behavior can change behind
  identical definitions.
