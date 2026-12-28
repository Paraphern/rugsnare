# Fail CI when an approved MCP tool changes

This offline example checks a synthetic payment agent. In `candidate.json`, the previously optional `currency` parameter becomes required for `quote_transfer`. The definition of `read_balance` stays the same. No server starts, no money moves and no approval changes. A definition change alone cannot establish malicious intent or reveal an implementation-only change.

## Run the three controls

From the repository root with Node.js 18 or newer, run the following command. The demo exits 0 only if all three expected gate decisions and both tool rows match.

```sh
node repro/tool-drift-ci/gate.mjs --demo
```

| Candidate compared with the trusted `reviewed.json` | Native `review archive` exit | Gate exit | Result |
| --- | --- | --- | --- |
| Identical snapshot | 0 | 0 | Clean |
| `candidate.json` | 0 | 1 | Review `quote_transfer` at `/inputSchema/required` |
| The same candidate with `complete: false` | 2 | 2 | Inconclusive |

## Check one candidate

```sh
node repro/tool-drift-ci/gate.mjs repro/tool-drift-ci/candidate.json
```

This command **exits 1** on purpose. The gate runs [RugSnare](https://github.com/Paraphern/rugsnare) `review archive PAIR.json full` in a temporary directory. The CLI exits 0 when it produces a report, even for an observed change or a context boundary. The gate requires a matched context and unique tool identities. It stops with 2 for a boundary, incomplete metadata, duplicate names, invalid input or a CLI failure. It prints counts and keeps candidate text out of CI logs. To use a separate trusted build, set `RUGSNARE_CLI` to its absolute `src/cli.js` path. The default uses the local checkout.

## Adapt for a public GitHub repository

1. Copy this directory into the trusted base branch. Replace both JSON fixtures with the same reviewed snapshot before enabling [the example workflow](workflow.example.yml) in `.github/workflows/`. Keep the original synthetic fixtures for `--demo` in a separate checkout.
2. Store one complete, sanitized observation per file, up to 1 MiB. Use unique keys, safe integers and finite numbers. Fractions use JavaScript double precision. Keep source, scope, profile and protocol explicit. Set `complete` and `extrasComplete` only when verified. Compare the same environment and permissions. Never commit private definitions.
3. Put the candidate in the PR at the fixed path in the workflow. The example uses an anonymous fetch for a **public** repository, checks the PR head SHA, and extracts only a regular JSON blob. It reads the gate and baseline from the trusted base commit and the CLI from the pinned release. Protect the workflow, gate and baseline with required review or a centrally enforced workflow.
4. Verify capture provenance separately. A PR can supply an old file or mislabel the context. A clean diff covers the supplied observations only. Review any intended change before a trusted maintainer updates the baseline separately. No CI job should approve its own candidate.
