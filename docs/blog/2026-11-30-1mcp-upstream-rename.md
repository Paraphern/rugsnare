# Which MCP server changed its tool? Replaying a rename behind 1MCP

Two local servers expose a tool called `echo`. A client sees both through one 1MCP endpoint. During an upgrade a tool disappears and another appears. Before changing the client configuration, a developer needs to know which upstream to inspect.

Here is a small test that makes that question concrete. It uses the published 1MCP agent 0.39.8, RugSnare's 1.7.0 source, and two local fixtures. No service credentials are needed. Run it on Linux or macOS with Node.js 24 and npm. The runner installs the pinned agent in a temporary directory and removes that directory when it finishes.

```sh
git clone --depth 1 --branch v1.7.0 https://github.com/Paraphern/rugsnare.git
cd rugsnare
node repro/1mcp/run.mjs
```

The two upstreams are named `alpha` and `beta`. The runner saves their initial tool definitions and requests a second listing to verify that the baseline is clean. It then changes only beta's fixture from `echo` to `echo_v2` and compares the next listing to the saved definitions.

```text
Before rename: clean
NEW beta / echo_v2
REMOVED beta / echo
```

The gateway supplies the upstream server and tool identity in the tool's `_meta["app.1mcp/route"]`. That is how the report can point to beta even though both servers originally exposed a tool with the same name. The runner also checks that alpha's entry stayed unchanged.

The two findings matter separately. A client configured to call beta's old tool may need an update. Its replacement needs review before the baseline is approved again. The fixture establishes that this particular change was a rename. In production the same pair of findings could come from deleting one tool and introducing a different one. The gateway's metadata identifies the upstream but does not establish intent or implementation equivalence.

Inside the example, the comparison returns exit code 1 for the changed listing. The example runner itself exits with 0 once it verifies the expected findings. When using a CI gate on your own configuration, run the comparison directly against a previously reviewed, committed baseline:

```sh
npx --yes rugsnare@1.7.0 diff --config .mcp.json
```

Which additional field would help you decide whether an upstream change requires a client migration? The [fixture and runner](https://github.com/Paraphern/rugsnare/tree/v1.7.0/repro/1mcp) are small enough to adapt to your own naming scheme. The [integration discussion](https://github.com/1mcp-app/agent/issues/694) documents the route metadata supplied by 1MCP.

Disclosure: This article was prepared with AI assistance for the RugSnare project. The example was run and its output checked before publication.
