# Identify which upstream tool changed behind 1MCP

From the repository root on Linux or macOS with Node.js 24 and npm, run:

```sh
node repro/1mcp/run.mjs
```

The script installs the published `@1mcp/agent@0.39.8` in a temporary directory, starts two local stdio fixtures through the aggregator and runs the RugSnare CLI from this checkout. The npm install needs network access. The fixtures need no account or API key.

Both upstreams start with a tool named `echo`. The script takes a baseline, checks that a second listing is clean, then renames only beta's tool and checks the JSON diff. Expected output after installation:

```text
Before rename: clean
NEW beta / echo_v2
REMOVED beta / echo
```

The runner expects RugSnare's second diff to exit 1 for drift. The runner itself exits 0 after verifying the two findings and alpha's unchanged entry. It uses the server and upstream identity advertised in 1MCP route metadata. Temporary config, dependencies and pins are removed on exit.
