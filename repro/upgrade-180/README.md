# RugSnare 1.8.0 candidate verification

This is an internal package test. The npm registry and release tags were left unchanged. The [English migration guide](../../product/MIGRATION.md) covers settings, review, recovery and the limits of rollback.

## What was installed

Linux x64, Node 24.24.0, npm 11.21.3. Each archive was built from its own package tree with `npm pack --ignore-scripts --offline` and installed under a separate empty prefix with an empty cache and lifecycle scripts disabled. The 1.7.3 build used the [release source](https://github.com/Paraphern/rugsnare/tree/1c398a4cff59eec01e5280af65f14d938934c43c/product). Its digest matched the 1.7.3 release record. Neither run downloaded a package from a registry.

| Local archive | SHA-256 |
| --- | --- |
| rugsnare-1.7.3.tgz | `45cb45e3b44f34e1899573871479fa2756b96c6538a8ebeb5009ebbaa033bcba` |
| rugsnare-1.8.0.tgz | `950e6d8ec28250cb092966e32b3989ba42e33d915bb21a125af255c5e4ca54a8` |

A future publication must verify the exact bytes produced by its own workflow. The candidate digest identifies only the local archive tested here.

## Results

| Check | Observation |
| --- | --- |
| Package suite | 688 tests passed locally, including 32 new tests. The offline prepack run produced an identical archive. |
| 1.7.3 to 1.8.0 | The old signed baseline produced a single POLICY finding. Both JSON and SARIF were parseable. A failed scan left the original bytes intact. |
| Rollback and second upgrade | Restored the original pins, signature and public key byte for byte. The previous CLI diff passed. Re-upgrading preserved the one-use reservation. |
| Shared single-use restriction | Ten trials with two separate proxy processes. Exactly ten calls reached the mock and ten were stopped. Another attempt after restart was denied. |
| Lost reply | The CLI tests cover clean exit, nonzero exit and termination after a write. The proxy reports unknown for tracked calls and keeps the reservation spent. |
| [stdio](../target-clients/README.md) and [Streamable HTTP](../target-http/README.md) | 90 complete sessions per transport. All 60 changed contexts stopped the second request. All 120 stable and final-period controls passed. |
| [Load and memory](../runtime-load/README.md) | 320,000 timed calls and 12,800 warmups across the previous and revised 1.8.0 candidates. Protected stdio throughput rose 24.3% in this comparison. Enabling target checks on the revised build still costs 20.2% over stdio and 3.6% over HTTP. |

The three CLI clients used standing tool permissions, local scripted model providers and synthetic servers. HTTP session traces confirm propagation to the next model request. The test did not inspect a human-facing UI. A backend can ignore an explicit destination. Validate important effects independently.

## Security review of the revised candidate

This internal review covered the two runtime proxies, signed state updates, launch configuration and operator diagnostics. The [previous package and results](https://github.com/Paraphern/rugsnare/blob/638137ffc173bc4605fbd675d94eb4a8b9a3e4b6/repro/upgrade-180/README.md) remain available for comparison. The following regression checks use disposable workspaces and local fixtures.

| Reviewed behavior | Evidence |
| --- | --- |
| Only a matching discovery reply changes a catalog. A newer listing supersedes delayed responses. Conflicts across pages and removed tools stay blocked. | [Stdio](../../product/test/proxy-catalog.test.js) and [HTTP](../../product/test/proxy-http-integrity.test.js) |
| Disabled tools stop an entire batch in observe mode. Invalid tool replies provide recovery advice with an unknown outcome. | Both transport suites above |
| Verification and parsing use the same pin bytes. A changed baseline or key during discovery stops the update. A verifier without a signing key preserves an existing signed baseline. | [Policy snapshots](../../product/test/policy-snapshots.test.js) and [scan integration](../../product/test/scan-e2e.test.js) |
| Stored HTTP credentials are checked against the configured URL. The local profile token is kept separate. Malformed configuration is preserved and routine webhook summaries hide private details. | [Credential tests](../../product/test/runtime-credentials.test.js) |
| File size and timestamps alone cannot approve the next call. Clock rollback cannot revive an expired approval. Log rotation and directory recreation preserve subsequent events. | [Destination](../../product/test/target-state.test.js), [expiry](../../product/test/access-evidence.test.js) and [event](../../product/test/events.test.js) checks |

Use a trusted operator directory and verification key. Stop concurrent writers during migration. The review does not certify third-party servers or client UIs. A privileged local process that can replace the trust root and the records together remains outside the model. The context source must be current, and the backend must respect the checked ID. Keep secrets out of command arguments and URLs. Explicit configuration reads can reveal private values.

## Repeat the upgrade checks

Use trusted copies of both archives and check the digests first. From the repository root with Bash, Node and Python 3, point `OLD_ARCHIVE` and `NEW_ARCHIVE` at the two absolute paths. This only uses a disposable installation and synthetic workspace.

```bash
work=$(mktemp -d)
npm install --prefix "$work/old" --cache "$work/cache-old" --offline --ignore-scripts --no-audit --no-fund "$OLD_ARCHIVE"
npm install --prefix "$work/new" --cache "$work/cache-new" --offline --ignore-scripts --no-audit --no-fund "$NEW_ARCHIVE"
python3 repro/upgrade-180/check.py "$work/old/node_modules/rugsnare" "$work/new/node_modules/rugsnare"
```

For offline evidence checks, keep the repository layout intact. The call traces contain synthetic labels and counts. No external client installation is needed for these checks.

```sh
npm test --prefix product
bash repro/client-matrix/verify.sh
node --test repro/target-guard/guard.test.mjs
python3 repro/target-clients/replay.py
python3 repro/target-http/replay.py
node repro/runtime-load/verify.mjs
node repro/runtime-load/compare.mjs repro/runtime-load/crossover product
```
