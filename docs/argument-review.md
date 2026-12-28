# Checking a call against two input schemas

Argument review is off by default. It leaves the signed tool pins and the catalog digest format unchanged. The development CLI offers a way to measure compatibility and a separate, narrowly scoped exception for a reviewed read-only operation.

## Start with observation

Run the development checkout from the project directory. Replace the server name and command with the ones normally used to start the proxy.

```sh
node product/src/cli.js run --name catalog --mode enforce --argument-mode shadow -- node reader.js
```

The proxy keeps normal enforcement. When it sees a complete listing, it compares each listed approved tool's signed input schema with the advertised one. In `.rugsnare/events.jsonl`, look for `kind: "argument-review"`. The `client` phase checks the supplied input before quarantine, including placeholders. Only calls that reach the final argument check get a `dispatch` observation. That check uses values after vault substitution. A later destination check can still block the request. Count actual requests at the receiver to measure delivery.

| Decision | Interpretation |
| --- | --- |
| `shared` | Both schemas accept these arguments. Other checks still apply. |
| `new-only` | Only the new schema accepts them. The old approval does not cover this input. |
| `old-only` | The old schema accepts them and the new one rejects them. |
| `neither` | Both schemas reject them. |
| `unknown` | Evidence is incomplete or at least one check is unsupported. |

An open object can already accept a newly documented property. Use the actual verdicts for the call. A shared input alone cannot establish that the tool still performs the same operation. The review records omit arguments, outputs and raw descriptions. Argument logging and canary capture are separate settings.

## Review a read-only exception

Use this mode only after independently checking that the operation reads data, that the existing choices keep their meaning and that the server honors the expected destination. A hint from the server cannot establish these facts. Use a separate server configuration and profile for each discovery scope. The proxy cannot authenticate the service behind an unchanged command or URL, inspect an opaque tenant switch or guarantee that a lookup has no side effects.

The only accepted difference is additional strings in **one existing top-level string enum**. For example, `selection` can change from `["a"]` to `["a","b"]`. All previous values must remain. Every other descriptor field must match, including wording, the output contract, annotations, any advertised route and all sibling input constraints. The exception excludes unknown extensions, changed defaults and unsupported input schemas.

1. Start with current, signed, approved pins. Keep the signer and public key under operator control.
2. Save the original descriptor and the proposed one as two local JSON files, each containing one tool object. Inspect the complete captures and confirm the exact server, command or URL, tool and profile. Use files with unique keys, at most 1 MiB each.
3. On the signing machine, authorize the pair only after verifying the read-only behavior. For a profile, include the same `--access-profile NAME` in both commands. HTTP profile launches also need their usual local bearer credential.

```sh
node product/src/cli.js arguments approve --server catalog --tool lookup \
  --before before.json --after after.json --read-only
node product/src/cli.js run --name catalog --mode enforce \
  --argument-mode verified-read -- node reader.js
```

4. Request a complete `tools/list` before using the tool. A client-paginated list cannot activate the exception, even on its last page. A private stdio refresh assembled and validated by the proxy can supply a complete snapshot. A newer listing or session invalidates prior evidence.

The operator signature covers the server, tool, profile, endpoint and pin binding, policy version and both exact descriptor digests. The proxy presents the original input schema. For the example above, a call choosing `a` can pass and a call choosing `b` stays blocked. A missing input, incompatible value or unknown result leaves the call blocked unless the input is legitimately optional and accepted by both schemas. Revocation, expiry, holds, profile rules, policy, budget and target restrictions remain independent. A `catalog` review event records the descriptor hashes for a presented exception. The proxy never retries the operation.

Keep durable return tracking on the original catalogs. For `--return-scope` use `--argument-mode shadow` or `off` and strict wording. The CLI rejects combining durable return tracking with definition substitution.

## Recover or turn it off

The operator-signed file is `.rugsnare/argument-reviews.json`. A changed, unreadable or missing review file, pin or signing proof observed on a protected call blocks the reviewed exception for the rest of that session. Restore verified state and restart. For a stale lock, first stop competing writers and verify the last signed file before removing its abandoned `.lock` file. Keep a backup in operator-controlled storage. Local signatures do not establish freshness if an entire earlier signed snapshot is restored.

To withdraw the exception, restart without `--argument-mode verified-read`. The usual input drift check will quarantine a changed tool. Apply a local revocation first if the tool must stay blocked even when its old definition returns. Keep that revocation in place through a rollback.

## Supported comparisons

The checker evaluates a conservative subset of draft-07 and 2020-12 or an omitted dialect. It supports types, properties, required keys, additional properties, homogeneous array items, scalar enums and constants, numeric and length limits. It checks every schema branch before using the result. Unsupported keywords, references, composition, defaults, malformed constraints and values outside the resource limits yield `unknown`. Limits include schema depth 24, 1,024 schema nodes, 256 entries per enum or required array, and value depth 32 with 8,192 nodes. The signed exception uses only a subset of those shapes.

See the [local comparison](../repro/argument-review/README.md) for the frozen inputs, receiver counts and separate controls.
