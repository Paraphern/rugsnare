# Bind a tool call to an approved workspace

[Русская версия](target-binding.ru.md)

**Development branch only.** This feature is unreleased and absent from RugSnare 1.7.3. Use the CLI in this checkout for the example.

A tool description and schema can stay the same while a client switches workspaces. If the tool takes an explicit destination such as `workspaceId`, an operator can restrict calls to one verified ID. RugSnare checks the argument before dispatch and can also check the active workspace in a trusted local file. It never supplies or corrects the ID.

## Try a single-use approval

Start in a Bash terminal at the repository root with Node.js 18 or newer. The [local server](../repro/target-guard/server.mjs) accepts only a synthetic item and two workspace IDs. This example uses a temporary directory and makes no external calls.

The first scan pins the fixture. Signing the local receipts creates the Ed25519 key. The second scan signs the baseline. For a real server, review its launch command, tool contract and destination independently before signing or approving anything.

```bash
repo=$PWD
tmp=$(mktemp -d)
cd "$tmp"
rugcheck() {
  node "$repo/product/src/cli.js" "$@"
}

printf '{"mcpServers":{"fixture":{"command":"node","args":["%s/repro/target-guard/server.mjs"]}}}\n' "$repo" > mcp.json
rugcheck scan --config mcp.json --server fixture
rugcheck receipts sign
rugcheck scan --config mcp.json --server fixture

rugcheck target approve fixture mark_processed workspaceId blue --context active --once
mkdir -p .rugsnare/contexts
printf '{"version":1,"target":"blue"}\n' > .rugsnare/contexts/active.json
rugcheck target list
```

Check that the listing shows `workspaceId=blue`, `context=active` and `once`. Start the proxy in the same terminal.

```bash
rugcheck run --name fixture --mode enforce --target-mode enforce -- node "$repo/repro/target-guard/server.mjs"
```

Enter these requests one line at a time, waiting for each reply. The fixture accepts this short exchange without a full MCP handshake.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"tools/list"}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"mark_processed","arguments":{"item":"ITEM-1","workspaceId":"blue"}}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"mark_processed","arguments":{"item":"ITEM-1","workspaceId":"blue"}}}
```

Request 2 should return `Recorded`. Request 3 should be blocked. Its `error.data` looks like this.

```json
{
  "reason": "target-consumed",
  "action": "Check the previous outcome before requesting a fresh approval. Repeating a write can apply it twice.",
  "outcome": "blocked"
}
```

Press **Ctrl+D** on an empty line to stop the proxy. The listing should now show `used`. The server should have recorded one request and written `ITEM-1` to the blue marker. Check that the green marker is absent.

```bash
rugcheck target list
wc -l requests.jsonl
printf "%s\n" "$(cat blue.marker)"
test ! -e green.marker && echo "No green marker"
```

Return to the checkout with `cd "$repo"`. Remove the temporary directory created above when you are done inspecting the local keys and evidence.

## Choose the scope and mode

Run these commands from the same trusted working directory as the proxy. Use `node "$repo/product/src/cli.js"` in place of `rugsnare` when running from source.

```text
rugsnare target approve SERVER TOOL ARGUMENT ID [--context NAME] [--once]
rugsnare target list [--json]
```

The signed tool schema must declare the argument as a top-level string. Choose a stable, non-secret ID. An approval replaces the previous restriction for that server and tool. Restart the proxy to load it. Keep any required `--context` and `--once` options when replacing it. The restriction cannot grant access denied by another check. Tools without a matching restriction keep their usual checks.

| Option on `run` or `canary record` | Behavior |
| --- | --- |
| `--target-mode off` | Default. Skips target checks. |
| `--target-mode observe` | Warns on mismatches. The call can still run. Observation does not reserve a use. |
| `--target-mode enforce` | Blocks a mismatched or unverifiable target. Requires `--mode enforce` and signed pins. |

Both active modes require a verified signed baseline and signed target approvals for the server. Keep the configured command and arguments or HTTP URL consistent with the signed server configuration.

With `--context active`, the proxy reads `.rugsnare/contexts/active.json` before each applicable dispatch. The explicit argument and current context must both match the approved ID. A context update takes effect on the next call without a restart. Without this option, only the explicit ID is checked against the approved destination.

With `--once`, enforcement reserves one use before transport submission. The reservation survives proxy restarts and upstream failures. This limits dispatch attempts and cannot guarantee that an operation completed exactly once.

## Recover from a block

Read `error.data.reason` or the bracketed reason on stderr. The message includes the next step, also available in `error.data.action`. A `blocked` outcome means this request stopped before dispatch. An `unknown` outcome means it may have run. Confirm the result on the server before retrying a write. A client may only show part of the message.

```sh
rugsnare explain modes
rugsnare explain list
rugsnare explain target-changed
rugsnare explain target-changed --lang ru
```

Use the offline lookup even if local settings are broken. Inspect `rugsnare target list` and the trusted workspace source before retrying.

| Reason | Next step |
| --- | --- |
| `target-missing` | Supply the exact string ID in the named argument. |
| `target-changed` | Check the argument and active workspace. If a move is intentional, independently verify the new ID, replace the approval and restart. |
| `target-unavailable` | Restore the trusted context file and verify its current value. |
| `target-endpoint`, `target-stale` | Check the launch command or URL and review the contract with `rugsnare diff`. Reapprove only after verifying the updated signed baseline. |
| `target-state-changed` | Check the signed approval store and restart after resolving any unexpected changes. |
| `target-consumed`, `target-use-unavailable` | Verify the previous outcome and local usage records. Resolve storage or permission problems. Issue a new approval only if another dispatch is intended. |

## What the check can establish

Protect signing keys, verification keys, approvals, context files and usage records from the caller and the upstream server. The disposable demo runs everything under one local account. In a deployment, use separate permissions and a trusted source for the context. Keep argument logs, canary traces and local ID listings private.

The server must honor the checked ID. A hidden account switch or a backend that ignores the argument can still send work elsewhere. Verify important effects independently. A successful RPC reply alone leaves the actual destination unproven.

`--cosmetic-mode reviewed-text` concerns the wording shown to the client. It keeps the approved description for eligible changes to repeated spaces between words or a final period. The default `strict` mode checks every edit. The optional mode requires signed pins and `--mode enforce`. Only simple sentences of up to 512 characters with an initial capital and at least two words in otherwise lowercase letters qualify. Digits, markup, embedded punctuation, hidden characters, changed words, mixed edits and schema changes receive no exception. The original `diff` comparison stays strict. Neither mode compares workspace IDs. Target checks work separately, even with an unchanged catalog.

Compare the [hidden workspace experiment](../repro/target-binding/README.md) with the [110 explicit-ID trials](../repro/target-guard/README.md) and their [recorded observations](../repro/target-guard/observations.jsonl). These local fixtures use synthetic clients and workspaces. The [separate three-client experiment](../repro/target-clients/README.md) uses real CLI binaries with scripted providers and a local mock.
