# Verify RugSnare 1.8.0

Check the archive before installation. If the hash differs, stop and check the version, registry and download.

| Artifact | SHA-256 |
| --- | --- |
| [npm archive](https://registry.npmjs.org/rugsnare/-/rugsnare-1.8.0.tgz) | `30256ed8aeeba989e30a828b45f6afbbd7706a703074aa728994c1f93fb04eca` |
| [Desktop extension](https://github.com/Paraphern/rugsnare/releases/download/v1.8.0/rugsnare-1.8.0.mcpb) | `6dfc6b35f8ff0442670bb81a26412c02c9816fbbe709900ccf0f69a591767851` |

## Verify a clean installation

Run these commands in Bash with Node.js 18 or later. On macOS, use `shasum -a 256` in place of `sha256sum`.

```bash
set -e
work="$(mktemp -d)"
cd "$work"
export npm_config_cache="$work/cache"
export npm_config_registry=https://registry.npmjs.org/
npm pack rugsnare@1.8.0 --ignore-scripts --prefer-online
echo "30256ed8aeeba989e30a828b45f6afbbd7706a703074aa728994c1f93fb04eca  rugsnare-1.8.0.tgz" | sha256sum -c -
npm install --ignore-scripts --offline --no-audit --no-fund ./rugsnare-1.8.0.tgz
node_modules/.bin/rugsnare --version
```

The CLI should print `rugsnare 1.8.0`. The two release files have different purposes and different digests.

## Trace the build

- [Release source](https://github.com/Paraphern/rugsnare/commit/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0)
- [npm publication log](https://github.com/Paraphern/rugsnare/actions/runs/50248439242)
- [Sigstore transparency log](https://search.sigstore.dev/?logIndex=4460510488)
- [npm attestations](https://registry.npmjs.org/-/npm/v1/attestations/rugsnare@1.8.0)

The initial publication job signed and submitted the package. Its immediate availability check ended while npm was still processing it. Use the [distribution checks](https://github.com/Paraphern/rugsnare/actions/workflows/finalize-180.yml) to inspect the separate download and installation tests.

For an existing installation, read the [upgrade and rollback guide](../product/MIGRATION.md) before refreshing pins. Compare with 1.7.3 first, then use `migrate check` and `migrate backup` in your project.
