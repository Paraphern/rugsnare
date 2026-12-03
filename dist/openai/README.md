# RugSnare for ChatGPT and Codex

The plugin compares two complete MCP tools/list snapshots and optionally checks client examples against both contracts. It runs locally in the agent's execution environment with Node.js 18+, without accounts, network calls or a running MCP server. The examples in the package are synthetic.

For Codex, run:

```sh
codex plugin marketplace add Paraphern/rugsnare --ref feat/openai-snapshot-plugin
codex plugin add rugsnare@rugsnare-tools
```

Ask: “Compare my reviewed and candidate MCP snapshots and check these example calls.” Attach the two JSON files and optional examples. For a demo, ask RugSnare to use its bundled examples.

The ZIP beside this file is the skills-only OpenAI package. Rebuild it from the repository root with `bash scripts/openai/build.sh dist/openai/rugsnare-openai.zip`. Only the build uses npm to obtain esbuild. The package includes the offline RugSnare comparator and Apache license. The plugin itself sends no files to a RugSnare service. Chat uploads follow the host platform's own data settings.
