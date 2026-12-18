# RugSnare

[![npm version](https://img.shields.io/npm/v/rugsnare.svg)](https://www.npmjs.com/package/rugsnare)
[![CI](https://github.com/Paraphern/rugsnare/actions/workflows/ci.yml/badge.svg)](https://github.com/Paraphern/rugsnare/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

RugSnare shows what changed in an MCP server after you approved it. Save the tool definitions your agent can see, then compare them on the next deployment. If a tool disappears, its instructions change, or its input schema starts requiring a new field, reviewers get a diff and CI can stop the rollout.

Chrome DevTools MCP 1.13.0 and 1.14.0 both listed 33 tools. Three input schemas changed, including `take_screenshot`. [Read the upgrade report](https://github.com/book000/chrome-mcp-router/pull/245#issuecomment-7269674909).

[Browse public scan reports](https://rugsnare.com/scans) or [run the two-server demo](repro/1mcp/README.md). If a report helped you review an upgrade, star RugSnare on GitHub to find it again.

**1.8.0 release candidate** · [Upgrade and rollback guide](product/MIGRATION.md) · Restrict a tool to a verified workspace ID, see why a call stopped and decide when it is safe to retry. Target checks are off by default. A separate opt-in mode keeps approved wording for narrow spacing or final period edits. [Setup and troubleshooting](docs/target-binding.md) · [Upgrade checks and test results](repro/upgrade-180/README.md)

**Version 1.7.3** · In stdio enforce mode, RugSnare now refreshes the tool catalog after a list change notification even if the client does not. Calls stay blocked until validation succeeds. [Release notes](https://github.com/Paraphern/rugsnare/releases/tag/v1.7.3)

**Version 1.7.0** records the upstream server and tool identity supplied by 1MCP. If two upstream servers both expose `echo`, the report identifies which one changed. The stdio and HTTP readers also reject incomplete tool listings before saving a baseline or reporting removals. [Changelog](product/CHANGELOG.md) · [Reproduce the two-server example](repro/1mcp/README.md)

![RugSnare showing a tool description change](docs/demo-drift.gif)

Reviewing an upgrade? Share the public repository or npm package and the two versions to get a short report for your PR. [Request a diff](https://github.com/Paraphern/rugsnare/discussions/38).

## Review client impact before upgrading

Run `npx --yes rugsnare@1.7.3 impact reviewed.json candidate.json examples.json`. Compare two saved tools/list results with your own example requests and responses, offline. The JSON report identifies which request the candidate rejects and which response an existing strict reader would reject. [Run the four-example pilot](repro/client-impact).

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
npx --yes rugsnare@1.7.3 scan --config .mcp.json
npx --yes rugsnare@1.7.3 diff --config .mcp.json
```

Run the first command once you have reviewed the server. Commit the generated `.rugsnare/pins.json`, `.rugsnare/pins.sig` and `.rugsnare/pins.pub.pem` together. Keep the private key local. Use the second command for subsequent checks. An unchanged listing exits with code 0. A detected change exits with code 1. If the change is intentional, review the diff before approving the updated baseline.

When upgrading from 1.7.2, review the server with the old verifier first. Version 1.7.3 reports POLICY until you scan the trusted build again.

For a first run without configuring a third-party service, the [control fixtures](corpus/atr-static/README.md) demonstrate two cases. Making a calendar argument mandatory and removing an allowed value triggers drift. Reordering JSON object keys in the notes tool stays clean.

## Check pull requests with GitHub Actions

After committing the baseline, add these steps to a workflow job with access to your configured MCP servers. Keep any required credentials in the runner environment.

```yaml
steps:
  - uses: actions/checkout@v4
  - uses: Paraphern/rugsnare/.github/actions/diff@5337f0625ccf6b60141a1661fea6f7c577ca0b7a
    with:
      config: .mcp.json
      version: '1.7.3'
```

The `version` input selects the npm CLI. See the [Action definition](.github/actions/diff/action.yml) for filtering, SARIF output and badge options.

## Use RugSnare from an MCP client

Desktop clients with MCPB support can install the [RugSnare 1.7.3 extension](https://github.com/Paraphern/rugsnare/releases/download/v1.7.3/rugsnare-1.7.3.mcpb). Its SHA-256 is `fa08debd92a9b452ada8c63a2582cc5b998c6fc2606e7146558d07ffc0a7c733`.

For a client that supports stdio MCP servers, add this entry.

```json
{
  "mcpServers": {
    "rugsnare": {
      "command": "npx",
      "args": ["--yes", "rugsnare@1.7.3", "mcp"]
    }
  }
}
```

- `pins_report` reads the project's local pin store. Call it with `{}` from the directory containing the pins.
- `drift_feed_status` fetches the public RugSnare drift feed when invoked. Pass `{}` for all entries, or filter by name with `{"server":"server-filesystem"}`.

[Official MCP Registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.Paraphern%2Frugsnare/versions/latest) · [Registry manifest](server.json)

HISTOR independently launched `rugsnare@1.6.1` from the official registry and reproduced RugSnare’s hash for the two tools returned by `tools/list`. [Signed observation](https://histor.modelmarket.dev/api/v1/labels/urn:uuid:97172d3e-40c0-4aee-90da-30a916dfa3b2) · [Comparison details](https://github.com/Paraphern/rugsnare/issues/25#issuecomment-7269660432)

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

## Verify the npm archive

[Verify 1.7.3](https://rugsnare.com/pin173) · [Earlier Base record for 1.7.2](docs/release-verification-1.7.2.md).

```sh
npm pack rugsnare@1.7.3
sha256sum rugsnare-1.7.3.tgz
```

The published SHA-256 is `45cb45e3b44f34e1899573871479fa2756b96c6538a8ebeb5009ebbaa033bcba`. The [build attestation](https://search.sigstore.dev/?logIndex=4451289707) identifies source commit `1c398a4cff59eec01e5280af65f14d938934c43c`.

RugSnare has zero npm runtime dependencies. The 1.8.0 candidate contains 656 package tests. To run it from a checkout, use `cd product && npm test`.

[Security policy](SECURITY.md) · [Release procedure](DEPLOY.md) · [Installation in Chinese](llms-install.zh.md) · [Installation in Japanese](llms-install.ja.md) · [Apache 2.0 license](LICENSE)
