# rugsnare - Copilot plugin

Pin the MCP tool contracts your agent was approved on; block the build when a server silently changes them. This folder packages RugSnare for GitHub Copilot (and any client that loads skills + MCP servers from a plugin folder).

## What you get

- `SKILL.md` - instructions the agent follows to pin contracts and read drift reports
- `.mcp.json` - RugSnare's own read-only MCP server (`drift_feed_status`: public drift data for popular MCP servers; `pins_report`: your local pin store)

## Install

1. [Verify RugSnare 1.10.1](../../docs/release-verification-1.10.1.md) before launching the plugin. The npm archive check uses Sigstore by default and requires internet access and npm with attestation support.
2. Copy this folder into your repository (for example, `plugins/rugsnare/`) or reference it directly. Review the pinned [MCP configuration](.mcp.json).
3. Ask the agent to follow [llms-install.md](../../llms-install.md) in the source repository. Review the proposed pins and CI changes before committing them.

## Manual install for a new project

Review the configuration first. A scan can start its server commands. If you have existing pins, follow the [upgrade and rollback guide](../../product/MIGRATION.md) before scanning. Inspect the files for private data. For [signed pins](../../docs/1.10.1.md#sign-the-first-baseline), also commit the signature and public key. Keep private keys out of Git.

```bash
npm i -D --save-exact rugsnare@1.10.1
npx rugsnare scan --config .mcp.json   # pin what you approved
```

After reviewing the saved baseline, stage it with `git add .rugsnare/pins.json`. In CI, `npx rugsnare diff --config .mcp.json` exits 1 on drift or a policy change.

License: Apache-2.0. No telemetry, zero runtime dependencies.
