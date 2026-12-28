## Verify npm releases with Sigstore

`rugsnare verify` now checks npm signatures and Sigstore provenance by default. It compares your local archive with the signed SHA-512 for the exact package and version and checks the publishing workflow in `Paraphern/rugsnare` on `main`. The file stays local and the verifier never runs its contents.

Use a trusted copy of RugSnare 1.10.1 and the trusted npm CLI bundled with Node.js. The command needs `npm audit signatures --json --include-attestations` support and internet access. Node.js 24 with npm 11.21.3 supports this workflow. The other CLI commands still support Node.js 18+.

```sh
npm pack rugsnare@1.10.1 --ignore-scripts --registry=https://registry.npmjs.org/
rugsnare verify rugsnare-1.10.1.tgz --version 1.10.1
```

If your scripts check a Base record, add `--chain base` explicitly. For older testnet records use `--chain base-sepolia`. The verifier never falls back to another method. Accept only exit code 0. Exit code 1 indicates a mismatch, and 2 means verification could not complete.

## See prompt and resource changes in pull requests

The [PR-diff Action](https://github.com/Paraphern/rugsnare/tree/v1.10.1/action/pr-diff) now reports changes to prompts or resources even when all tool definitions stay the same. Use `Paraphern/rugsnare/action/pr-diff@v1.10.1` with `rugsnare-ref: v1.10.1`.

## Upgrade from 1.10.0

Check your current baseline with the previous CLI first. Back up the project, keys and checkpoints. The verifier policy includes the package version. Review any `POLICY` finding before refreshing pins and comparing the server again.

[Upgrade and rollback](https://github.com/Paraphern/rugsnare/blob/v1.10.1/product/MIGRATION.md) · [First installation and verification](https://github.com/Paraphern/rugsnare/blob/v1.10.1/docs/release-verification-1.10.1.md) · [Release guide](https://github.com/Paraphern/rugsnare/blob/v1.10.1/docs/1.10.1.md)

## Release files

| Artifact | SHA-256 |
| --- | --- |
| [rugsnare-1.10.1.tgz](https://registry.npmjs.org/rugsnare/-/rugsnare-1.10.1.tgz) | `624871db45cd10623d84088950ab197bdb6ba133db61ef861ef6b84802c94214` |
| [rugsnare-1.10.1.mcpb](https://github.com/Paraphern/rugsnare/releases/download/v1.10.1/rugsnare-1.10.1.mcpb) | `83da229f09da0db1ecf1e11430739ccfc69810113fa9e29fabdcfe325e00a2af` |

The npm attestations cover only the npm archive. Verify the desktop extension separately using its SHA-256.

[npm package](https://www.npmjs.com/package/rugsnare/v/1.10.1) · [Attestations](https://registry.npmjs.org/-/npm/v1/attestations/rugsnare@1.10.1) · [Release verification](https://rugsnare.com/pin1101)
