# RugSnare

[![npm version](https://img.shields.io/npm/v/rugsnare.svg)](https://www.npmjs.com/package/rugsnare)
[![CI](https://github.com/Paraphern/rugsnare/actions/workflows/ci.yml/badge.svg)](https://github.com/Paraphern/rugsnare/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

**Detect MCP tool drift after approval.** [RugSnare](https://github.com/Paraphern/rugsnare) pins tool descriptions and schemas. Fail CI on a change, compare two saved catalogs offline, or use the local proxy in `enforce` mode to hold changed tools for review.

## Try a change without connecting to a server

From this checkout with Node.js 18 or newer, run the synthetic payment example. It uses local files only.

```sh
node repro/tool-drift-ci/gate.mjs --demo
```

The example makes `currency` mandatory for `quote_transfer`. The `read_balance` definition stays the same. The [example CI check](repro/tool-drift-ci/) returns **0** for a match, **1** for a change and **2** when it cannot compare the snapshots. The demo checks all three outcomes. No money moves.

| What do you need to do? | Start here |
| --- | --- |
| Pin a baseline and fail CI on drift | [GitHub Actions](#check-pull-requests-with-github-actions) · [Offline CI example](repro/tool-drift-ci/) |
| Compare saved `tools/list` responses | [Archive format and worked example](docs/1.10.1.md#compare-two-archived-listings) |
| Hold a changed tool in Claude Code or Cursor | [Local proxy setup](https://rugsnare.com/guides/mcp-tool-drift) |
| Reapprove one tool and keep other approvals intact | [Selective review with signed pins](product/README.md#review-one-tool) |

**Source checkout only** · [Compare two raw tools/list files](docs/archive-files.md) with explicit capture context. This command is not in npm 1.10.1.

A changed definition can be a routine upgrade or a sign of an MCP rug pull. An unchanged definition cannot establish what code the server runs.

Chrome DevTools MCP 1.13.0 and 1.14.0 both listed 33 tools. Three input schemas changed, including `take_screenshot`. [Read the upgrade report](https://github.com/book000/chrome-mcp-router/pull/245#issuecomment-7269674909).

[Browse public scan reports](https://rugsnare.com/scans) or [run the two-server demo](repro/1mcp/README.md). Bookmark the [RugSnare](https://github.com/Paraphern/rugsnare) repository to revisit the examples when you next upgrade.

![RugSnare showing a tool description change](docs/demo-drift.gif)

Reviewing an upgrade? Share the public repository or npm package and the two versions to get a short report for your PR. [Request a diff](https://github.com/Paraphern/rugsnare/discussions/38).

## Review client impact before upgrading

Run `npx --yes rugsnare@1.10.1 impact reviewed.json candidate.json examples.json`. Compare two saved tools/list results with your own example requests and responses, offline. The JSON report identifies which request the candidate rejects and which response an existing strict reader would reject. [Run the four-example pilot](repro/client-impact).

## Install with Homebrew

On macOS or Linux with Homebrew installed:

```sh
brew install paraphern/rugsnare/rugsnare
rugsnare --version
```

Run `rugsnare scan` and `rugsnare diff` from your project. Homebrew installs Node.js as a dependency. [Formula and upgrade instructions](https://github.com/Paraphern/homebrew-rugsnare)

## Try it in a project

Use Node.js 18 or newer. From a project with a trusted MCP configuration, run the following commands. Replace `.mcp.json` with the path to your client's configuration. For a local stdio entry, scanning starts the server command in that file.

```sh
npx --yes rugsnare@1.10.1 scan --config .mcp.json
npx --yes rugsnare@1.10.1 diff --config .mcp.json
```

Run the first command once you have reviewed the server. Inspect `.rugsnare/pins.json` for private data before committing. A new project without a signing key starts with unsigned pins. For [signed pins](docs/1.10.1.md#sign-the-first-baseline), commit `pins.json`, `pins.sig` and `pins.pub.pem` together. Keep the private key local. Use the second command for subsequent checks. An unchanged listing exits with code 0. A detected change exits with code 1. If the change is intentional, review the diff before approving the updated baseline.

Already have pins? Run `diff` with the previous CLI first, even when upgrading from 1.10.0. A `POLICY` result means the verifier changed and the server comparison has yet to run. Back up the project and review every server before replacing the baseline. Follow the [upgrade and rollback guide](product/MIGRATION.md).

For a first run without configuring a third-party service, the [control fixtures](corpus/atr-static/README.md) demonstrate two cases. Making a calendar argument mandatory and removing an allowed value triggers drift. Reordering JSON object keys in the notes tool stays clean.

## Check pull requests with GitHub Actions

After committing the baseline, add these steps to a workflow job with access to your configured MCP servers. Keep any required credentials in the runner environment.

```yaml
steps:
  - uses: actions/checkout@v4
  - uses: Paraphern/rugsnare/.github/actions/diff@ace485ad0785cab3918cac4bdde767dcc643114c
    with:
      config: .mcp.json
      version: '1.10.1'
```

The `version` input selects the npm CLI. See the [Action definition](.github/actions/diff/action.yml) for filtering, SARIF output and badge options.

For a comment summarizing changes to tools, prompts and resources, see the [PR-diff Action](action/pr-diff). Use `Paraphern/rugsnare/action/pr-diff@v1.10.1` with `rugsnare-ref: v1.10.1`. Its summary includes prompt and resource changes even when every tool stays the same.

## Use RugSnare from an MCP client

Desktop clients with MCPB support can install the [RugSnare 1.10.1 extension](https://github.com/Paraphern/rugsnare/releases/download/v1.10.1/rugsnare-1.10.1.mcpb). Check the extension separately. Its SHA-256 is `83da229f09da0db1ecf1e11430739ccfc69810113fa9e29fabdcfe325e00a2af`. The npm attestations cover only the npm archive.

For a client that supports stdio MCP servers, add this entry.

```json
{
  "mcpServers": {
    "rugsnare": {
      "command": "npx",
      "args": ["--yes", "rugsnare@1.10.1", "mcp"]
    }
  }
}
```

- `pins_report` reads the project's local pin store. Call it with `{}` from the directory containing the pins.
- `drift_feed_status` fetches the public RugSnare drift feed when invoked. Pass `{}` for all entries, or filter by name with `{"server":"server-filesystem"}`.

[Official MCP Registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.Paraphern%2Frugsnare/versions/latest) · [Registry manifest](server.json)

## Independent checks and use of the corpus

In [Table 8 of a December 2026 preprint](https://arxiv.org/html/2612.25397#S6.T8), researchers at Meta report how 17 defenses handled 21,902 recorded MCP changes. They [pinned the source](https://github.com/facebookresearch/mcp-tool-authorization/blob/a5e87b8dd298661d53a2495b6d21b6f10a0e6120/NOTICE.md#L167-L179) for [RugSnare 1.6.0](https://github.com/Paraphern/rugsnare/blob/d51fb0b1e55fd119d6463a497c4a8e35b9a9a5ce/product/package.json#L1-L3). Observe mode logged warnings on 99.1% of change events. Enforce mode held a tool or the whole list for review on 99.1%. In each mode, RugSnare left the returning tool itself unflagged in 57 of the 81 events where a tool reappeared.

The researchers modeled how operators would respond. The percentages measure how often a change triggered a response. The study did not measure attacks prevented or prompts seen by users. [Read the methodology and our follow-up checks](docs/research/meta-replay-2026-12.md).

- HISTOR independently launched `rugsnare@1.6.1` from the official registry and reproduced RugSnare’s hash for the two tools returned by `tools/list`. [Signed observation](https://histor.modelmarket.dev/api/v1/labels/urn:uuid:97172d3e-40c0-4aee-90da-30a916dfa3b2) · [Comparison details](https://github.com/Paraphern/rugsnare/issues/25#issuecomment-7269660432)
- [KyttoMCP’s Swift regression test](https://github.com/heyitsjakub/KyttoMCP/blob/f5220d2e160b78dfe9332f513a3e16da8d3f7dee/macos/KyttoCore/Tests/KyttoCoreTests/ContractGuardCorpusTests.swift#L5-L43) uses our key-order fixtures to check that reversing JSON object keys leaves a contract unchanged and that a field type change still registers.
- [StillOS](https://github.com/StillOSdev/mcp-census-server/blob/70f65211289ed36a831e28eadb5ad6e13f7c7db5/RECONCILIATION-RUGSNARE.md#L33-L37) matched 9 of the 22 packages in our drift-watch corpus to its own data and compared 65 pairs of releases.

[Returning tools](docs/return-store.md) · [Argument compatibility](docs/argument-review.md) · [Output review](docs/output-review.md)

## What a finding tells you

A diff identifies a change in the contract exposed to the client. For example, a renamed tool can break an existing workflow even when both old and new implementations are benign. A change in a description can also warrant a security review. Determining intent or verifying what the implementation does requires separate evidence. An unchanged contract can still conceal a change in server behavior.

| Developer question | Where to start |
| --- | --- |
| Which upstream behind 1MCP renamed a tool? | [Runnable example with two local servers](repro/1mcp/README.md) |
| Which public MCP packages changed this week? | [Weekly drift reports](audits/WEEKLY.md) |
| What did the historical npm survey count? | [October audit with version ranges, findings and reproduction steps](audits/npm-top-mcp-drift-2026-10.md) |
| How are tool definitions hashed and changes classified? | [Pin format and comparison rules](docs/PIN-SPEC.md) |
| Can I quarantine a changed tool during a session or replay calls before an upgrade? | [CLI guide, proxy modes, canaries and signed receipts](product/README.md) |
| How do the checks map to OWASP and Agent Threat Rules? | [OWASP mapping](docs/OWASP-ASI-MAPPING.md) · [ATR mapping](docs/ATR-MAPPING.md) |
| What have upstream developers confirmed, and what remains unverified? | [External MCP findings — December 7, 2026](docs/external-findings-2026-12-07.md) |

## Release history

**[Version 1.10.1](https://github.com/Paraphern/rugsnare/releases/tag/v1.10.1)** · `rugsnare verify` now checks npm signatures and Sigstore provenance by default. Base is optional for releases with an on-chain record. [Verify the archive](#verify-the-npm-archive) · [Upgrade from 1.10.0](docs/1.10.1.md#upgrade-an-existing-project)

**[Version 1.10.0](https://github.com/Paraphern/rugsnare/releases/tag/v1.10.0)** · Review and approve a change to one tool at a time. Keep a returning tool on hold across restarts with a protected checkpoint. Compare repeated tool definitions offline without granting access. [Try the worked example](docs/1.10.0.md) · [Upgrade and rollback guide](product/MIGRATION.md)

**Version 1.8.0** · Restrict a tool to a verified workspace ID, see why a call stopped and decide when it is safe to retry. Target checks are off by default. [Setup and troubleshooting](docs/target-binding.md) · [Upgrade checks and test results](repro/upgrade-180/README.md)

**Version 1.7.3** · In stdio enforce mode, [RugSnare](https://github.com/Paraphern/rugsnare) refreshes the tool catalog after a list change notification even if the client does not. Calls stay blocked until validation succeeds. [Release notes](https://github.com/Paraphern/rugsnare/releases/tag/v1.7.3)

**Version 1.7.0** records the upstream server and tool identity supplied by 1MCP. If two upstream servers both expose `echo`, the report identifies which one changed. The stdio and HTTP readers also reject incomplete tool listings before saving a baseline or reporting removals. [Changelog](product/CHANGELOG.md) · [Reproduce the two-server example](repro/1mcp/README.md)

## Verify the npm archive

Use a trusted copy of RugSnare 1.10.1 in an empty directory. First install? Follow the [independent npm checks](docs/release-verification-1.10.1.md#first-installation) before running downloaded code.

```sh
npm pack rugsnare@1.10.1 --ignore-scripts --registry=https://registry.npmjs.org/
rugsnare verify rugsnare-1.10.1.tgz --version 1.10.1
```

The check needs internet access and a trusted npm CLI bundled with Node.js that supports `npm audit signatures --json --include-attestations` (for example, Node.js 24 with npm 11.21.3). RugSnare compares the local SHA-512 with the signed npm publication and Sigstore provenance for this package, version and GitHub workflow. The archive stays local and is never executed by the check.

Use `--chain base` explicitly to check a [recorded release](docs/release-verification-1.7.2.md). Verification never switches methods on failure. In CI, accept only exit code 0.

The npm archive for 1.10.1 has SHA-256 `624871db45cd10623d84088950ab197bdb6ba133db61ef861ef6b84802c94214`. [Verification guide](https://rugsnare.com/pin1101) · [Source and checksums](docs/release-verification-1.10.1.md) · [npm attestations](https://registry.npmjs.org/-/npm/v1/attestations/rugsnare@1.10.1) · [Release source](https://github.com/Paraphern/rugsnare/tree/v1.10.1)

Earlier releases · [1.10.0](https://rugsnare.com/pin1100) · [1.8.0](https://rugsnare.com/pin180) · [1.7.3](https://rugsnare.com/pin173)

RugSnare has zero npm runtime dependencies. To run the package tests from a checkout, use `cd product && npm test`.

[Security policy](SECURITY.md) · [Release procedure](DEPLOY.md) · [Installation in Chinese](llms-install.zh.md) · [Installation in Japanese](llms-install.ja.md) · [Apache 2.0 license](LICENSE)
