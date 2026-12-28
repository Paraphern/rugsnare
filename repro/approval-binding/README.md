# A portable comparison for reviewed tool definitions

Run these offline checks from the repository root with Node.js 18 or later and Python 3.9 or later. Both use standard libraries.

```sh
node --test product/test/approval-binding.test.js
python3 repro/approval-binding/check.py
```

[The Node implementation](../../product/src/approval-binding.js) and [the Python reader](check.py) independently calculate the same 20 digests and reject nine unsupported records in [the frozen vectors](vectors.json). A null expectation means rejection. Python reads the fixture directly and never invokes Node. Both implementations and the synthetic fixtures come from this project. External implementation and deployment results remain unmeasured.

## What to compare

Call `approvalDigest(record)` with exactly six fields. The caller supplies the five context identifiers from trusted local configuration.

| Field | Meaning |
| --- | --- |
| `upstream` | Identity of the reviewed upstream |
| `originalName` | Name on that upstream before aliasing |
| `scope` | Discovery context, including any relevant access profile |
| `target` | Reviewed destination or account |
| `policyRevision` | Revision of the applicable policy |
| `tool` | Entire reviewed descriptor, including the public invocation name |

For example, the baseline has the public name `lookup` and upstream name `read`. Its digest is `4d58d41d733a913b30befc105fbf0db12311831acd91e4992355c9006e0bd769`. Reordering keys preserves it. A changed destination, policy, source, scope, upstream name or public alias yields a different digest. Edits to the output schema, annotations, title and routing metadata also change the result. Array order matters. Keep defaults exactly as reviewed, even where an omitted field has the same effective meaning as an explicit value.

## Reproduce the bytes

1. Use a decoded JSON tree with unique object keys and at most 64 levels below the record root. Allow null, booleans, Unicode scalar strings, objects, arrays and integers from −9007199254740991 through 9007199254740991. Encode numbers as integer literals. Reject duplicate keys, numeric rounding and invalid text before decoding can discard evidence. A caller passing an already decoded record is responsible for this step.
2. Require the five identifiers and `tool.name` to be strings containing a character other than ASCII space. Exclude ASCII controls and DEL from identifiers. Require an object for `tool.inputSchema` and for `tool.outputSchema` if present. A present description must be a string. Preserve all descriptor fields. Validate the actual MCP schema separately.
3. Add the field `format` with the exact value `rugsnare.approval/1` at record level. Recursively order object keys by unsigned UTF-16 code units. Use compact JSON with ECMAScript string escaping, preserve Unicode without normalization and encode as UTF-8 without a BOM or trailing newline. Return the SHA-256 digest in lowercase hexadecimal.

The `utf16-keys` case includes an astral key, a private-use character, numeric-looking names and control characters. The composed and decomposed strings in two other records intentionally differ.

## Boundaries

Keep the existing three-field [PIN-SPEC §3.2](https://github.com/Paraphern/rugsnare/blob/eb14ab2920b413165045b110534ce028bc84d505/docs/PIN-SPEC.md#L231-L260) catalog digest and previously signed pin files unchanged. Never reconstruct this record from a partial catalog or a reduced pin. An unsupported input must stop comparison. Treat any difference as requiring review.

The digest conveys no permission, signature, authenticated identity, call arguments or freshness guarantee. It cannot detect an invisible change of backend. Recheck current discovery, scope, destination, policy, revocations and the exact requested call after any wait. These vectors do not alter the wire protocol or the proxy's grants.
