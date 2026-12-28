# Persist a tool hold across proxy restarts

RugSnare 1.10.0 supports this optional feature for local stdio and HTTP proxies. If you are upgrading from 1.8.0, [review and migrate existing pins](../product/MIGRATION.md) first.

Use `--return-scope` when a tool that disappeared must remain blocked until an operator checks its return. The scope combines the configured server name, a stable operator-chosen discovery ID and the optional access profile. Use one scope per consistent view of the catalog, including account and permissions. Keep these launch settings under operator control. Starting another scope, changing profiles or dropping the option can bypass a deployment's intended restrictions.

| Mode | A previously matching tool disappears and returns unchanged |
| --- | --- |
| Ordinary enforcement | Reports the return in the current process. The usual authorization checks apply. |
| `--hold-on-return` | Keeps the tool blocked until the process exits. |
| `--return-scope team-a` | Persists the hold. Requires explicit review, restart and a complete list before use. |

## Enable for a new scope

1. Stop older proxies for this scope. Verify the signed pin store, server command and arguments or exact HTTP URL, profile and destination. The recorded endpoint must match the launch. Keep the same trusted pin verification key. Back up these files and any pre-existing return records.
2. Select a non-secret scope ID. Start with an ASCII letter or digit and use at most 128 letters, digits, periods, underscores or hyphens. To detect project-directory rollback, put the checkpoint outside the directory being restored. Set the same absolute `RUGSNARE_RETURN_CHECKPOINT_DIR` on all commands and processes, including the operator's commands. Use a separate checkpoint directory per project.
3. On the machine with the current pin signing key, initialize this scope **once**. These examples assume a v1.10.0 checkout at the current project root with `catalog` pinned to the exact command `node server.js`.

```sh
export RUGSNARE_RETURN_CHECKPOINT_DIR="$HOME/.local/state/catalog-example/return-checkpoints"
node product/src/cli.js returns init --server catalog --scope team-a
node product/src/cli.js doctor --runtime --name catalog --mode enforce --return-scope team-a -- node server.js
node product/src/cli.js run --name catalog --mode enforce --return-scope team-a -- node server.js
```

For HTTP, supply the signed URL with `--url` instead of the stdio command. When a profile is in use, pass the same `--access-profile` to initialization, diagnostics, launches, listing and review. Keep any required HTTP credential separate. The durable mode requires strict descriptions. Use argument review in off or shadow mode. Reviewed-text substitutions and verified-read schema substitutions are excluded from this mode.

4. Have the client request `tools/list` through the proxy and follow all cursors. Repeat after reconnects and changes. At startup and during discovery the proxy rejects premature calls locally. It never queues or replays them. A complete matching list establishes presence. A later complete list in this scope without the name establishes a hold, even if the proxy restarted between observations. Failed, unfinished or ambiguous pages cannot establish that disappearance.

A scope begins without earlier observation history. Carry any existing manual denials forward with explicit revocation. A proxy cannot reconstruct an absence it never saw.

## Review a returning tool

Request a fresh, complete list through the proxy. The held tool stays hidden, so review the trusted pins, server identity, current descriptor and destination separately. An operator can inspect the local hold record with

```sh
node product/src/cli.js returns list --server catalog --scope team-a
```

A row with `held: true` and `reviewable: true` includes the observation time, a contract digest and a one-use confirmation value. Only a fresh explicit listing matching the currently signed definition can supply it. The comparison covers the tool hash, output schema, effective annotation hints and advertised route. The contract binds the endpoint and complete signed pin, including the approval time and verification policy. The advertised route cannot prove the identity of a remote backend.

Re-check the exact tool before applying its confirmation. Replace `CONFIRM_FROM_LIST` with that row's 64 hexadecimal characters.

```sh
node product/src/cli.js returns review --server catalog --scope team-a --tool lookup --confirm CONFIRM_FROM_LIST
```

Confirmations expire after five minutes according to the operator's clock. Any scope update invalidates earlier values. Request a new list if a confirmation expired or another writer advanced the record. A private notification refresh can block a call but cannot supply a review token. If the definition changed, review the new baseline through the ordinary pin workflow before considering release of this hold. Rescanning alone never releases it.

Restart proxies after review and complete discovery again. Running proxies cannot inherit the new decision. Review removes one denial. It does not update the signed pins, extend their lifetime, clear revocations, override profiles, change a destination or restore a consumed single use.

### Find held tools in a large scope

From a repository checkout, pipe a fresh list into the read-only summary. Use the same CLI, checkpoint directory and access profile as the proxy.

```sh
node product/src/cli.js returns list --server catalog --scope team-a | node tools/return-review.mjs
```

The helper shows only held names, with the shortest review windows first. It omits confirmation values and contract digests. The snapshot can become stale before the displayed time runs out. For a held name without current evidence, check the signed definition and request a complete listing through the proxy. Use the original `returns list` again before each individual review. Every scope update invalidates earlier confirmation values. The helper cannot change a hold or verify the source of pasted JSON.

## Storage, recovery and rollback

Each scope uses a hashed filename under `.rugsnare/returns/` and a matching digest in the checkpoint directory. Without an override, the checkpoint is local to `.rugsnare/return-checkpoints/`. Both contain private operational data. Exclude both from source control. The proxy needs write access to the state and checkpoint. It does not require the private signing key. Keep the key and both directories inaccessible to untrusted clients and servers. Run untrusted children under separate filesystem permissions.

Each update takes an exclusive local lock and re-reads current state. The writer flushes temporary files and atomically renames them one at a time. On systems with directory synchronization it also flushes the containing directories. A failed write can leave a lock or mismatched files. Every dispatch checks the current state again. This adds synchronous disk I/O. Use a local filesystem with reliable exclusive creation and atomic rename. No network filesystem or distributed transaction guarantees apply. A call already sent cannot be recalled.

- A scope can contain up to 10,000 names and its state file must fit within 1 MiB. The byte limit may be reached sooner. The proxy stops allowing calls on verification or persistence failure.
- If the lock persists, stop all writers first. Preserve the affected files and inspect the interrupted update. Restore the **latest verified** pair from trusted storage before clearing a stale lock and restarting. If freshness is uncertain, keep access closed and preserve outstanding denials using explicit revocation. Never initialize over a missing record.
- Restoring only the state or only the checkpoint breaks their match. A live proxy also rejects a revision older than one it already observed. Restoring both to a consistent older pair can evade detection after restart. An independently protected current checkpoint is required to detect that rollback. An ordinary local digest cannot protect against someone who controls both locations or the whole machine.
- Before reverting to a version without this feature, stop the scoped proxies, export the outstanding holds using `returns list`, apply equivalent denials to `.rugsnare/revocations.json` and test that each is blocked. Keep the state and checkpoint. If an equivalent restriction cannot be verified on the older version, keep the affected deployment stopped.

## Reproduce the local checks

```sh
cd product
node --test test/return-store.test.js test/review-cli.test.js
```

The test fixtures use temporary signing keys, separate child processes, stdio streams and loopback HTTP. They cover competing writers, interruption between file replacements, missing or older records, expiry, independent profiles and destination restrictions. The receivers count zero calls under the hold, one after explicit review and fresh discovery, then zero additional calls after revocation. These synthetic tests do not establish remote execution, human approval or power-loss durability on a specific machine.
