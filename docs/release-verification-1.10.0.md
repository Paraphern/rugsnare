# Verify RugSnare 1.10.0

Check the archive before installation. If the hash differs, stop and check the version, registry and download.

| Artifact | SHA-256 |
| --- | --- |
| [npm archive](https://registry.npmjs.org/rugsnare/-/rugsnare-1.10.0.tgz) | `7ec13e3a7b1c435d0746acb1165b2f6a0c74c61dd0cd9e7da83d2a689aee90bb` |
| [Desktop extension](https://github.com/Paraphern/rugsnare/releases/download/v1.10.0/rugsnare-1.10.0.mcpb) | `8c1dfe6efe1adcff3a6a9948d85fd9d84ec29c9d728ea2a74114a2e599ed84b5` |

## Verify a clean installation

Run these commands in Bash with Node.js 18 or later. On macOS, use `shasum -a 256` in place of `sha256sum`.

```bash
set -e
work="$(mktemp -d)"
cd "$work"
export npm_config_cache="$work/cache"
export npm_config_registry=https://registry.npmjs.org/
npm pack rugsnare@1.10.0 --ignore-scripts --prefer-online
echo "7ec13e3a7b1c435d0746acb1165b2f6a0c74c61dd0cd9e7da83d2a689aee90bb  rugsnare-1.10.0.tgz" | sha256sum -c -
npm install --ignore-scripts --offline --no-audit --no-fund ./rugsnare-1.10.0.tgz
node_modules/.bin/rugsnare --version
```

The CLI should print `rugsnare 1.10.0`. The two release files have different purposes and different digests.

## Trace the build

- [Review the source at the release tag](https://github.com/Paraphern/rugsnare/tree/v1.10.0)
- [Inspect the npm attestations for rugsnare@1.10.0](https://registry.npmjs.org/-/npm/v1/attestations/rugsnare@1.10.0)
- [Find the v1.10.0 run in the publication workflow](https://github.com/Paraphern/rugsnare/actions/workflows/npm-provenance.yml)

Check that the reported package, version, repository and source revision correspond to this release. The npm evidence covers the npm archive. Check the desktop extension separately against its own digest above.

For an existing installation, read the [upgrade and rollback guide](../product/MIGRATION.md) before refreshing pins. To upgrade directly from 1.8.0, compare with the old CLI first and save the complete trusted project.
