# RugSnare Security & Release Signing

## Verify a release

Starting with 1.10.1, the default check verifies the npm archive against npm signatures and Sigstore provenance. Use an independently trusted RugSnare 1.10.1 installation and a trusted npm CLI installed alongside Node.js. The check needs internet access and npm support for `npm audit signatures --json --include-attestations`.

```sh
npm pack rugsnare@1.10.1 --ignore-scripts --registry=https://registry.npmjs.org/
rugsnare verify rugsnare-1.10.1.tgz --version 1.10.1
```

Check the exact package, version and SHA-512 against the signed statements. Expect `Paraphern/rugsnare` and `.github/workflows/npm-provenance.yml` on `refs/heads/main`. Stop on any nonzero exit. The [verification guide](docs/release-verification-1.10.1.md) includes first-installation checks, the source revision check and separate SHA-256 values for the npm archive and MCPB extension. Only the npm archive is covered by the npm attestations.

For releases with a published [ReleaseLog entry](docs/release-verification-1.7.2.md), use `--chain base` explicitly. For legacy testnet entries use `--chain base-sepolia`. There is no automatic fallback between Sigstore and Base. Release verification is separate from checking your project's signed MCP tool pins.

## Release signing key

For historical releases that provide a detached OpenPGP signature, use the dedicated signing-only Ed25519 key. Compare the full fingerprint before relying on the signature.

```
Fingerprint: 8728 9542 A1FB 9A9A EA60  974B EEEA D334 8C93 D91E
UID:         RugSnare Releases <releases@rugsnare.com>
Created:     2026-09-29
Type:        ed25519, sign-only, no expiry
```

Check available historical records against this fingerprint, including the `FingerprintPublished` event described in the [ReleaseLog history](contracts/releaselog/DEPLOY.md). Report any discrepancy. To verify an accompanying signature, replace `X.Y.Z` with the release version after importing the trusted public key.

```sh
gpg --verify rugsnare-X.Y.Z.tgz.sig rugsnare-X.Y.Z.tgz
```

## Public key

```
-----BEGIN PGP PUBLIC KEY BLOCK-----
mDMEaruclBYJKwYBBAHaRw8BAQdAVVxkqm6dd38aogwLbrQmhfNllUSWfHia0z0k
8d0TxsK0KVJ1Z1NuYXJlIFJlbGVhc2VzIDxyZWxlYXNlc0BydWdzbmFyZS5jb20+
iJAEExYKADgWIQSHKJVCofuamupgl0vu6tM0jJPZHgUCaruclAIbAwULCQgHAgYV
CgkICwIEFgIDAQIeAQIXgAAKCRDu6tM0jJPZHgGVAP4iShWn3UbR94c4k3+KvMCr
//pa5rRNgMMlfDO1UjYLOgD/Qo5Cs8QfihhEXtBoq6YPk5DJbS847R9Rwug3xU2p
Nww=
=Up/v
-----END PGP PUBLIC KEY BLOCK-----
```

## Reporting a vulnerability

Open a GitHub security advisory (Security → Report a vulnerability) or email
releases@rugsnare.com. Crypto bug bounty is planned from the public treasury
once payments go live.

## Key rotation

If the signing key is ever compromised: a rotation notice will be signed with
the OLD key (if possible), published here, mirrored to the ENS text records,
and a new ReleaseLog contract will be deployed with the new fingerprint.
Releases signed by the retired key after the rotation date must be rejected.
