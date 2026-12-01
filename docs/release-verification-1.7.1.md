# Reproducing the RugSnare 1.7.1 release integrity check

RugSnare checks the integrity of MCP tool definitions; the same principle is applied to its own release archive. Version 1.7.1 is a distribution-only update of 1.7.0. The stable MCP implementation and tool definitions are unchanged.

## Verified evidence

| Item | Observed value |
|---|---|
| npm archive | https://registry.npmjs.org/rugsnare/-/rugsnare-1.7.1.tgz |
| SHA-256 | `2950ab1c1c44b1a382b308c4a12641abced9efffbabc8a2ab54b42319ef87bdb` |
| Attested source commit | `7f8048b76b9dd49bd056364b8bd80cd793fe26d2` |
| Git tag | `v1.7.1` (same commit) |
| Provenance | [SLSA v1 attestation in Sigstore](https://search.sigstore.dev/?logIndex=4204358774) |
| Base contract | [ReleaseLog on Base Mainnet](https://basescan.org/address/0x78406c32F2054C7DF91aD0A2C258Ad0936838B1e), chain 8453 |
| Contract timestamp | 2026-12-01 22:31:27 UTC |
| Release tests | 535 passed, zero failed |
| Verification logs | [Registry, attestation and Base checks](https://github.com/Paraphern/rugsnare/actions/runs/46760819977) |

## Reproduce

Use a fresh directory, Node.js and a recent npm CLI:

```sh
npm pack rugsnare@1.7.1
sha256sum rugsnare-1.7.1.tgz
npx --yes rugsnare@1.7.1 verify rugsnare-1.7.1.tgz --version 1.7.1 --chain base
npm init -y
npm install --ignore-scripts --save-exact rugsnare@1.7.1
npm audit signatures
```

Compare the hash against the contract independently, for example by calling the read-only `getRelease(bytes32)` function for version key `0x31a7fbae8cd9be657055192eac3963c4f9e6c68aa2cc67ca44d28b9479dbfe5e`. Check the signed provenance subject digest and source commit, not merely the presence of a provenance badge. The npm metadata does not contain a gitHead field for this release; the verified attestation identifies the source commit instead.

## What this establishes — and what it does not

Trusted Publishing uses GitHub Actions OIDC instead of a long-lived npm publishing token. The verified provenance binds the package digest to the source repository and commit. The Base record independently anchors the published archive's SHA-256. These checks complement each other; neither demonstrates that the code is free of vulnerabilities or that a third party has audited every runtime behavior. The verification above was conducted using public data in our project CI, not a third-party audit. We do not claim a particular SLSA build level.

The tagged npm source, release metadata and on-chain record remain immutable in our release procedure. Later documentation or distribution updates do not alter the published npm bytes or move the tag.
