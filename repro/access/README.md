# Live revocation fixture

This fixture accepts only a harmless `read` call, returns synthetic text and
records the number of upstream dispatches. In `revoke` mode it atomically
publishes an operator revocation after accepting the first call. In `control`
mode it does not. No actual tool effects or remote model calls are involved.

Automated CLI smoke test: `node --test repro/access/access.test.mjs` from the
repository root. This launches the actual RugSnare CLI and a synthetic MCP
client (not an AI host).

For each real CLI client, start with a fresh disposable working directory and
run `node /absolute/repository/repro/access/seed.mjs /path/to/disposable`.
Set the client's MCP process working directory to that disposable directory.
Configure its MCP server command as:

```sh
node /absolute/repository/product/src/cli.js run --name fixture --mode enforce --approval-max-age 3600 -- node /absolute/repository/repro/access/stub.mjs revoke /path/to/disposable
```

Then request two calls to `read` in the same session using synthetic inputs.
Test both the standing-approval and one-time-approval modes when available.
Repeat with `control` in fresh directories. Record actual client version,
approval method and prompts, second request attempted, proxy revocation
denial, upstream dispatch count, and any excluded attempt. Do not equate the
absence of a second server call with a proxy denial: the host may not attempt
the tool. The expected upstream counts for a valid two-attempt trial are one
for revoke and two for control. Run ten fresh sessions per condition.

The [development-branch measurements](../client-matrix/README.md#live-revocation)
cover Claude Code 2.1.273, Copilot CLI 1.0.114 and Codex CLI 0.164.0 using
scripted loopback providers, disposable profiles and the actual stdio proxy.
The [replay runner](../client-matrix/replay.sh) includes the standing, remembered
and one-time approval conditions. The earlier 270 trials covered rediscovery
on 1.7.3 only.
