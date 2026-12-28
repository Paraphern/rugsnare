# Verify RugSnare 1.10.1

Check the npm archive before running it. Use a trusted RugSnare 1.10.1 executable and a trusted npm installation alongside Node.js with support for `npm audit signatures --json --include-attestations`. Node.js 24 with npm 11.21.3 is one such setup. The check requires network access. Other RugSnare commands still support Node.js 18 and later.

## Check the archive with Sigstore

If you already have a trusted verifier, run these commands in an empty directory. For a [first installation](#first-installation), start with npm itself. The 1.10.0 CLI used Base by default.

```sh
npm pack rugsnare@1.10.1 --ignore-scripts --registry=https://registry.npmjs.org/
rugsnare verify rugsnare-1.10.1.tgz --version 1.10.1
```

The default is equivalent to adding `--sigstore`. RugSnare uses npm to verify registry signatures and attestations. It checks the SHA-512 of the local bytes against the signed publication and Sigstore provenance for `rugsnare@1.10.1`. The expected source is [Paraphern/rugsnare](https://github.com/Paraphern/rugsnare), workflow [`.github/workflows/npm-provenance.yml`](https://github.com/Paraphern/rugsnare/blob/v1.10.1/.github/workflows/npm-provenance.yml), ref `refs/heads/main`. The verifier checks the workflow certificate identity and reports the attested source commit. Compare that commit with the [release tag](https://github.com/Paraphern/rugsnare/tree/v1.10.1). The check never uploads or executes the file you pass in.

| Exit code | Action |
| --- | --- |
| 0 | Verification succeeded. Review the release before deploying it. |
| 1 | Mismatch. Stop and investigate the file, version and reported evidence. |
| 2 | Verification could not complete. Check the command, npm version, network and availability of attestations before retrying. |

There is no automatic fallback between Sigstore and Base. A successful check establishes package origin and integrity. Review source changes and the behavior of your configured servers separately.

## First installation

Use a fresh directory outside any existing project, with a simple name such as `rugsnare-check`. Download the tarball without running package scripts and [check its SHA-256](#release-files) against a trusted copy of this release record.

```sh
npm pack rugsnare@1.10.1 --ignore-scripts --registry=https://registry.npmjs.org/
```

Use a trusted npm CLI to [verify the registry package](https://docs.npmjs.com/generating-provenance-statements/#verifying-provenance-attestations) independently. Keep scripts disabled.

```sh
npm init -y
npm install --ignore-scripts --save-exact --no-fund --no-audit --registry=https://registry.npmjs.org/ rugsnare@1.10.1
npm audit signatures --json --include-attestations --registry=https://registry.npmjs.org/ > signatures.json
```

Stop on any error. Inspect `signatures.json` for empty `missing` and `invalid` arrays and a single verified entry for `rugsnare@1.10.1` with both the npm publish and SLSA provenance bundles. After a successful audit, display the signed statements with Node.js.

```sh
node -e "for (const item of require('./signatures.json').verified[0].attestationBundles) console.log(Buffer.from(item.bundle.dsseEnvelope.payload, 'base64').toString())"
```

Decoding alone cannot verify a signature. In both statements, compare the subject name `pkg:npm/rugsnare@1.10.1` and SHA-512 with your archive. Check the repository, workflow and ref above and match the source commit to [v1.10.1](https://github.com/Paraphern/rugsnare/tree/v1.10.1). The [public attestations](https://registry.npmjs.org/-/npm/v1/attestations/rugsnare@1.10.1) and [publication run](https://github.com/Paraphern/rugsnare/actions/workflows/npm-provenance.yml) are useful for tracing the build.

Only after these checks, run the verified local CLI to check your archive. On Windows use `node_modules\.bin\rugsnare.cmd` for the executable.

```sh
./node_modules/.bin/rugsnare verify rugsnare-1.10.1.tgz --version 1.10.1
```

## Release files

| Artifact | SHA-256 |
| --- | --- |
| [npm archive](https://registry.npmjs.org/rugsnare/-/rugsnare-1.10.1.tgz) | `624871db45cd10623d84088950ab197bdb6ba133db61ef861ef6b84802c94214` |
| [Desktop extension](https://github.com/Paraphern/rugsnare/releases/download/v1.10.1/rugsnare-1.10.1.mcpb) | `83da229f09da0db1ecf1e11430739ccfc69810113fa9e29fabdcfe325e00a2af` |

The npm evidence covers the tarball only. Check the MCPB file separately against its own digest. Replace the filename for the desktop extension. For the SHA-512 comparison above, use `sha512sum` on Linux, `shasum -a 512` on macOS or `-Algorithm SHA512` in PowerShell.

| Platform | SHA-256 command |
| --- | --- |
| Linux | `sha256sum rugsnare-1.10.1.tgz` |
| macOS | `shasum -a 256 rugsnare-1.10.1.tgz` |
| PowerShell | `Get-FileHash rugsnare-1.10.1.tgz -Algorithm SHA256` |

## Optional Base checks

Use a separate command only for releases with a published ReleaseLog record. This example uses the [1.7.2 record](release-verification-1.7.2.md).

```sh
npm pack rugsnare@1.7.2 --ignore-scripts --registry=https://registry.npmjs.org/
rugsnare verify rugsnare-1.7.2.tgz --version 1.7.2 --chain base
```

Use `--chain base-sepolia` for historical testnet entries. Use `--contract` or `--rpc` only with a trusted on-chain configuration. This check compares the archive SHA-256 with the selected ledger entry. A Base transaction is optional for 1.10.1.

Before updating existing pins, read the [upgrade and rollback guide](../product/MIGRATION.md).
