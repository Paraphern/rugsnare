# Release procedure (DEPLOY)

Sigstore provenance and npm signatures are the primary checks for npm releases from 1.10.1. A Base entry is optional. Release verification, MCP tool pin signing and desktop extension checks are separate procedures.

## Prepare a release

1. Review the release diff. Update `product/package.json`, the changelog and migration instructions. Match both version fields in `server.json`, `product/server.json` and `registry/rugsnare.server.json`. Check the CLI examples, plugins, Actions, README files, website, sitemap and release notes.
2. Run `cd product && npm test` and check CI across the supported platforms. Exercise the installed package, upgrade a copy of the previous trusted project and verify rollback. Review any `POLICY` result before changing a baseline. If updating signed pins, commit the reviewed `pins.json`, `pins.sig` and `pins.pub.pem` together under `.rugsnare/`. Keep the private key local.
3. Pack from the reviewed source with `npm pack --ignore-scripts` in `product/`. At the repository root, run `python3 -I tools/build-mcpb.py` and `python3 -I tools/verify-mcpb.py`. Record the two separate SHA-256 values in the release workflows, verification page, notes and documentation. Confirm a fresh build produces identical bytes.
4. Review the [publication workflow](.github/workflows/npm-provenance.yml) and the version-specific release request together. For 1.10.1 the marker is `.github/release-requests/npm-1.10.1` with content `1.10.1`. Its change on a pull request triggers preflight. **Merging that change to main requests npm publication.** Confirm the version is new and publication is authorized before merging.

## Publish and verify

1. Record the publishing commit from `main`. The workflow tests and packs that commit and publishes the reviewed archive with npm Trusted Publishing and `--provenance`. Use the one-time setup below before the first release.
2. Check the registry from a fresh cache. Confirm the exact package, version, `dist.integrity`, reviewed SHA-256 and the npm `latest` tag. Use a trusted verifier from the reviewed checkout. For 1.10.1 run `node product/src/cli.js verify rugsnare-1.10.1.tgz --version 1.10.1` on the registry download. Use a trusted npm installation alongside Node.js with support for `npm audit signatures --json --include-attestations`.
3. Require a successful Sigstore check and independently compare the attested source commit to the publishing commit. Check `gitHead` if present. Stop on mismatches or missing evidence. A Base record cannot substitute for a failed Sigstore check. The [release verification guide](docs/release-verification-1.10.1.md) covers the evidence and first installation.
4. Confirm finalization creates the immutable `vX.Y.Z` tag at the publishing commit. Check the GitHub release notes and download both public assets without credentials. Compare each digest with its reviewed value and check the MCPB separately. npm attestations cover only the npm archive.
5. Check both versions in the public `io.github.Paraphern/rugsnare` MCP Registry entry. Verify the published Docker image against the tested image. Check the live website, versioned verification page and extension download. For 1.10.1 use [the verification page](https://rugsnare.com/pin1101).
6. Check the [Homebrew tap](https://github.com/Paraphern/homebrew-rugsnare) against the published npm URL and SHA-256. Test the formula and confirm the installed CLI reports the expected version. Verify the standalone PR-diff Action below when it changes.

If a registry or CDN is still catching up, retry the read and check the original publishing run. After an npm publication, resume only the failed downstream steps at the reviewed commit. Never publish the same version twice.

## Optional Base record

For a separately authorized on-chain record, use the [ReleaseLog procedure](contracts/releaselog/DEPLOY.md). Verify the event's version string, version key and archive SHA-256 before linking the transaction. Only describe a release as pinned on Base after checking its record with `--chain base`. Preserve historical records.

## npm Trusted Publishing (one-time setup)

In https://www.npmjs.com/package/rugsnare/access configure a GitHub Actions trusted publisher:

- GitHub user: `Paraphern`
- Repository: `rugsnare`
- Workflow filename: `npm-provenance.yml`
- Environment: none (workflow does not declare one).
- Allow direct `npm publish`; dist-tag management is not required.

Use the npm package owner's authenticated session. Keep long-lived npm tokens out of GitHub. See [npm Trusted Publishers](https://docs.npmjs.com/trusted-publishers/) for setup requirements.

## The rule: release tags are immutable

**Never move, re-point or delete a released version tag.** In 0.5.1 the release tag, Docker fix and npm metadata identified different commits. Keep one publishing commit for the release and its provenance.

For a Docker rebuild, verify the source commit and use the [Docker workflow](.github/workflows/docker.yml) on the matching tag. Publish documentation corrections on `main`. A separately versioned action can have a floating major alias, as described below.

## Publishing the PR-diff Action (Paraphern/rugsnare-pr-diff)

The in-repository implementation lives in `action/pr-diff/`. Consumers can use `Paraphern/rugsnare/action/pr-diff@v1.10.1` with `rugsnare-ref: v1.10.1`. The [standalone Action](https://github.com/Paraphern/rugsnare-pr-diff) has its own release numbers. Publish it separately when the action changes.

1. Sync the reviewed `action/pr-diff/pr-comment.mjs` and `action/pr-diff/action.yml` into the standalone repository. Update its own README and examples.
2. Set `rugsnare-ref` to the exact RugSnare tag and verify every imported API is present at that tag.
3. Create a new immutable action tag and GitHub release only after testing. Document the RugSnare version it runs and the exercised cases.
4. Update the standalone floating `v1` alias to the verified action release commit. Leave all exact version tags intact.
5. Verify at the tag, not at `main`: (a) fetch each file at `?ref=vX.Y.Z`
   and hash-compare against local; (b) full-fidelity run — clone rugsnare at
   the `rugsnare-ref` default tag, run the published `pr-comment.mjs`
   (RUGSNARE_SRC=<clone>/product/src) against a known drift stand, expect
   the exact findings count and exit 1.
