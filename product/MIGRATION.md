# RugSnare 1.10.1 migration and rollback

## Upgrade from 1.10.0

A bare `verify FILE --version VERSION` now verifies an npm archive with Sigstore. Update scripts that require a specific on-chain pin to pass `--chain base` or `--chain base-sepolia`. Explicit RPC or contract options still select ReleaseLog. If evidence is unavailable, the command exits 2 without querying another source. Keep a trusted verifier separate from the archive you intend to verify. See [release verification](https://github.com/Paraphern/rugsnare/blob/v1.10.1/docs/release-verification-1.10.1.md).

This patch does not change MCP approval rules. The policy identifier includes the release version, so an existing project can still report POLICY. With writers stopped, back up the entire project including keys and external checkpoints. Check the original configuration with the previous CLI. With 1.10.1, run `migrate check` and `migrate backup`, save the backup ID separately, review the original server builds and launch settings, then scan on the trusted signing machine. Verify the signature and run `diff` before restarting. For rollback, retain the previous executable and follow the steps below. Review or carry forward all active holds and revocations.

The `review archive` command is read-only and optional. It has a distinct report format. Check `comparability` before using its rows. A partial result identifies conflicting names without picking a definition. The new optional `definitionComparison` field accounts for exact variants independently of name ambiguity. `review archive PAIR.json indexed` also provides source positions. A complete variant comparison never lifts a conflict. Continue to use the strict upgrade command for existing automation. No change to signed policy, live discovery or migration is required.

Keep the previous binary, the complete trusted project and the latest journal head for each server. Test a separate copy. Stop other writers and proxies before changing approved pins. First run `rugsnare migrate check` with the installed version and back up the workspace. Repeat the check with the new binary. A policy change requires an explicit full review of every original server in the source configuration. Only run `scan --config ORIGINAL.json` after that review. The command starts the configured servers. Check the signature, compare approvals, shared instructions and endpoints, and verify that an incomplete or duplicate catalog cannot advance the baseline.

Review the new forecast and inspect again before selective acceptance. Tickets are scoped to a verifier version. Keep old journal entries and use the matching old engine for historical replay when projection rules change. A missing journal has an all-zero initial head. Verify the separately stored head on an established journal before appending. Keep the approved pin pair, keys and any return checkpoints together. Test rollback in a copy before use. Verify exact restored bytes and signature with the old engine. Use a separate directory for each installation. The direct transition from 1.8.0 does not require installing a 1.9 candidate.

## Upgrade from 1.8.0

Keep 1.8.0 installed separately. Work in a protected test copy with disposable credentials and inert servers before making a deployment decision. Set `OLD` and `NEW` to absolute paths to the two executables. Use the same reviewed project directory and launch configuration for both. Stop other writers first.

1. With the stable executable run `"$OLD" diff --config servers.json`. Inspect any differences and stop on incomplete evidence. Preserve the client launch configuration, access profiles, verification keys, revocations and destination state separately.
2. Run `"$NEW" migrate check` and `"$NEW" migrate backup`. Save the printed backup ID outside the deployment. The backup covers the pin file and its signature only. An initial diff with the new executable reports a policy version change. It does not establish that the catalog matches.
3. Review the exact server builds with the operator. On the original signing machine run `"$NEW" scan --config servers.json` only after review, including every pinned server. Check `"$NEW" diff --config servers.json` again. If this project pins the RugSnare MCP server, review the new wording of `drift_feed_status` and `pins_report`.
4. For durable holds, protect a fresh checkpoint directory outside ordinary backup restores. Export `RUGSNARE_RETURN_CHECKPOINT_DIR` with the same absolute path for every process. Initialize only a new scope with `"$NEW" returns init --server catalog --scope team-a`. Supply the same access profile on every command when used. Check the actual launch first.

```sh
"$NEW" doctor --runtime --name catalog --mode enforce --return-scope team-a --argument-mode shadow --review-output -- node server.js
"$NEW" run --name catalog --mode enforce --return-scope team-a --argument-mode shadow --review-output -- node server.js
```

Replace the example endpoint with the exact signed command or use the signed HTTP URL. Complete discovery through all pages. A newly initialized scope has no prior observation history. Carry pre-existing denials forward explicitly. Keep the signer separate from untrusted processes. See [return review and recovery](https://github.com/Paraphern/rugsnare/blob/v1.10.0/docs/return-store.md).

## Moving from 1.9 release candidates or 1.10 previews

RugSnare 1.10 keeps the default per-tool scope. The verifier policy includes the package version, so review that change first. The offline digest and proof commands never migrate a grant. For an optional catalog-wide pause, use signed pins with `--mode enforce --quarantine-scope catalog` and finish discovery. Test a valid call, a changed sibling, and recovery after a complete approved list. Removing this flag returns to per-tool scope. Older proxies do not provide this restriction. Stop the affected route before a downgrade if the organization requires it.

Keep the previous candidate archive and original operator evidence. Work on a separate copy. Verify the signed baseline with `migrate check` and back it up before changing anything. Use the same reviewed endpoint, scope, profile, checkpoint directory and restrictions. If any of these cannot be confirmed, keep the deployment stopped. Never initialize over an existing return checkpoint.

Review the full original descriptor before scanning under the new policy. A policy migration can add a supplemental `presentationHash` to an existing pin without renewing its approval time. A routine scan under the same policy leaves an unchanged approval untouched. Older signed pins without this evidence cannot use the new exceptions. Compare and approve the original tool explicitly if needed. Keep `--cosmetic-mode strict` for durable return scopes. No flag changes the output of `diff`.

Review automation that filters on the structural label. The default diff still reports drift. Some supported enum and nullable rewrites now appear as `NOTATION` and are excluded by `--schema-only`. Read `descriptionReview` independently of the structural label. Keep strict text comparison unless the signed, opt-in mode has been separately assessed. The new offline commands do not migrate grants. Check a denied call, an unaffected call and the actual destination after each switch.

## Roll back to 1.8.0

Stop every client and proxy for the affected scopes. Use `"$NEW" returns list --server catalog --scope team-a` for each scope and profile. Save the state and checkpoint separately. Map every outstanding hold to an explicit server and tool entry in the existing `.rugsnare/revocations.json`, preserving all other revocations. If several scopes share a name, deny it across those scopes on the older version. Include any restrictions that relied on the newer route or argument checks. If the records are unreadable or equivalent restrictions cannot be enforced, leave the affected proxy stopped.

Use `"$NEW" migrate rollback "$BACKUP_ID" --confirm` with the trusted digest from step 2. Verify the restored pins and signature with `"$OLD" migrate check` and `"$OLD" diff --config servers.json`. Keep access controls and consumed grants current. Restore the reviewed 1.8.0 launch configuration without flags unavailable in that version, verify denials on the test receiver and confirm an unaffected control before allowing traffic. An older binary cannot read return holds. Never silently discard them.

---

# Upgrading from RugSnare 1.7.3 to 1.8.0

**Start with the old CLI and the server configuration you already reviewed.** A scan saves approved definitions. Running it just to clear a warning could accept changes you have not inspected.

Use a separate test directory first. The examples below use Bash, two local CLI installations and a file named `servers.json` containing the original servers. Replace the example paths. Use the same project directory throughout. The proxy uses that directory's `.rugsnare` state.

## 1. Review and back up

Stop the proxies and other processes that can write the same files. Keep the 1.7.3 installation and the reviewed client configuration available for recovery.

```sh
OLD=/path/to/old/node_modules/.bin/rugsnare
NEW=/path/to/1.8.0/node_modules/.bin/rugsnare
"$OLD" --version
"$NEW" --version
"$OLD" diff --config servers.json
```

Stop if that comparison reports an unexpected change, invalid signature or unreachable server. Investigate with the old CLI before continuing. Use a trusted environment. The comparison can start the configured servers.

```sh
"$NEW" migrate check
"$NEW" migrate backup
```

These two commands work locally. The first reports the versions, number of servers and signature status. It cannot verify live server behavior. The second saves the exact pin file and its signature, if present, in `.rugsnare/backups/`. Keep the printed 64-character SHA-256 digest separately. Protect the original verification key, credentials and client configuration independently. The backup excludes those files.

If a key exists but the old pins are unsigned, verify their origin and re-sign the reviewed definitions with the previous CLI first. Use the original signing machine for signed upgrades. A machine with only the public key can verify the baseline but cannot sign the replacement.

An unchanged scan of a current signed baseline can run with only the public key. If the scan would change the saved bytes, repeat it on the machine with the matching private key. When RugSnare reports a missing signature, a changed key or a modified baseline, stop all writers and restore the reviewed `pins.json`, `pins.sig` and `pins.pub.pem` together. Check the key fingerprint against a trusted copy before continuing.

## 2. Check launch options

Place every proxy option **before** `--`. Older versions could consume proxy options from the server's arguments. Version 1.8.0 stops ambiguous launches and names the option to move. A missing runtime configuration uses the defaults. An unreadable or malformed configuration stops startup.

```sh
"$NEW" doctor
"$NEW" doctor --runtime --name catalog --mode enforce --fail-closed -- node server.js
```

This checks local defaults and a proposed launch. It does not start a child, open an HTTP port, contact the model, use a single-use approval or inspect an already running process. For HTTP, replace the separator and server command with `--url` and the reviewed URL. A warning can indicate a valid configuration in which particular calls will be denied. Resolve problems marked `[PROBLEM]` before launching.

- If the server itself needs an option with the same name, add `--pass-server-options` before `--` only after confirming the intent. Set the proxy's own protections separately.
- `wrap SERVER` and `unwrap SERVER` take only a server name. For custom checks, configure `run` directly. Keep the original, unwrapped configuration for `scan`, `diff` and `approve`. A wrapper points at a proxy and does not identify the original server for review.
- `--mode observe` reports contract changes. Use `--mode enforce` to quarantine changes. Destination checks default to `off`. Description checks default to `strict`. Review the choices with `explain modes`. Revocations and disabled tools still apply.
- For HTTP, an explicit `--config` must include the named server. Match `--url` to its original endpoint before using saved credentials. Keep the local profile token separate from upstream URLs and headers. Use environment-backed headers for secrets. URLs can appear in stored definitions and launch commands.
- Keep `revocations.json` and `access-profiles.json` as regular files under `.rugsnare`, each at most 1 MiB. Use atomic replacement when updating revocations. Restart after a profile change.
- Repair a damaged `.rugsnare/config.json` before using `config set`. The command preserves unreadable settings. Routine summaries hide private webhook details. Run `config get alertWebhook` only in a private terminal.

## 3. Migrate the complete baseline

The first comparison with a different CLI version returns exit 1 and a single `POLICY` finding. The server comparison has not yet run. JSON preserves the policy versions. SARIF uses rule `RS005`. The output is suitable for a CI review step. Do not ignore other errors or automatically replace the pins in CI.

Run these commands only after the previous comparison and a review of the exact server builds and launch settings. Include all previously pinned servers. Avoid changing the working directory or the upstream builds between review and scan.

```sh
"$NEW" scan --config servers.json
"$NEW" diff --config servers.json
"$NEW" doctor
```

A complete scan with a changed verifier version also saves the previous baseline and prints its rollback digest. A failed, incomplete or conflicting scan leaves the prior baseline unchanged. A change to the verifier does not by itself renew an existing approval's timestamp. The optional target and access checks require a current signed baseline. Recheck grants with `target list` and use `doctor --runtime` with the actual production options before switching the client to the new CLI. Keep target IDs out of tickets and public logs.

## 4. Check a block before retrying

```sh
"$NEW" explain list
"$NEW" explain target-changed
"$NEW" explain upstream-unknown
```

- `blocked` means the proxy stopped this request locally. Check the reason, the named argument and the recommended action.
- `unknown` means an operation may already have run. Verify its effect independently before retrying. A one-use approval is spent before submission and remains spent after restart.
- For stdio, keep request IDs unique. After a reused ID or more than 4,096 distinct IDs, the proxy warns that response matching is unreliable. Start a fresh session. The proxy avoids attributing a lost response to an ambiguous ID.
- For `catalog-unavailable`, check the server response and restart discovery from the first `tools/list` page. Use only the cursor received on the previous page. If a tool disappears from the current catalog, `tool-absent` means you need to confirm that the server still offers it. For a failed private refresh, reconnect.
- Send one call at a time when troubleshooting. An emergency revocation or a disabled tool blocks the entire batch even in observe mode. Enforce mode rejects all request batches.

## 5. Restore the previous baseline if needed

Stop all writers. Verify the saved digest against the independent copy. Replace `SAVED_SHA256` with the digest from step 1.

```sh
"$NEW" migrate rollback SAVED_SHA256 --confirm
"$OLD" diff --config servers.json
```

Rollback first saves the current baseline. It checks the backup's digest and signature requirements, then restores the original pin bytes and signature. It refuses to revive removed or unapproved tools. If recovery is refused, keep the proxies stopped, verify the trusted key and use your independently reviewed backup procedure. Do not delete the signature or the usage records.

The command does not change installed software, client commands, keys, revocations, context, target approvals, usage records or audit logs. Restore the previous client configuration separately. **1.7.3 lacks the new runtime restrictions.** If the deployment relies on those restrictions, keep it stopped until equivalent protection is in place. Restoring pins cannot undo an operation on a remote server.
