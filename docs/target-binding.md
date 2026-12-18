# Check where a tool call goes and troubleshoot blocked requests

**1.8.0 release candidate.** This feature is absent from RugSnare 1.7.3. Use the CLI in this checkout for the example. Read the [upgrade and rollback guide](../product/MIGRATION.md) before changing an existing baseline.

A tool description and schema can stay the same while a client switches workspaces. If the tool takes an explicit destination such as `workspaceId`, an operator can restrict calls to one verified ID. RugSnare checks the argument before dispatch and can also check the active workspace in a trusted local file. It never supplies or corrects the ID.

## Start here

- **A call stopped.** Find the code in the proxy message and [look up the next step](#recover-from-a-block). If the result is unknown, check the server before retrying.
- **You want to protect a workspace.** [Try the local example](#try-a-single-use-approval), then [choose a mode](#choose-the-scope-and-mode). Use an ID that the server actually honors.
- **An update changed the wording.** [Check which edits qualify](#handle-minor-description-edits) before enabling the optional formatting exception.

To see help without starting a server, run these commands from the repository root. All three work offline and leave your project settings unchanged.

```sh
node product/src/cli.js explain modes
node product/src/cli.js explain list
node product/src/cli.js explain target-changed
```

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
| `--mode observe` | Reports changes in tool definitions. This is the default unless the local configuration overrides it. |
| `--mode enforce` | Quarantines changed and unapproved tools. Calls to them are blocked. |
| `--target-mode off` | Default. Skips target checks. |
| `--target-mode observe` | Warns on mismatches. The call can still run. Observation does not reserve a use. |
| `--target-mode enforce` | Blocks a mismatched or unverifiable target. Requires `--mode enforce` and signed pins. |
| `--cosmetic-mode strict` | Default. Review every edit to a tool description. |
| `--cosmetic-mode reviewed-text` | Show the approved text when only eligible spacing or a final period changed. |

Both active target modes require a verified signed baseline and signed target approvals for the server. If these are missing or invalid, the proxy cannot start with the requested check, even in target observation mode. Revocations and disabled tools still apply in all modes.

### Use an existing server

Run `rugsnare doctor` to check local settings. Replace `run` with `doctor --runtime` in a proposed launch command to inspect its options without starting a proxy. First review the server configuration and run `rugsnare diff` against the baseline. A scan saves the current definitions. Avoid using it as a shortcut to clear a block. Use the same operator directory for approval and for the proxy.

For a server named `catalog` with a tool named `fetch`, the example below restricts the top-level field `workspaceId` to `blue`. A change to a display label leaves that ID intact. A change to the ID itself matters. This approval is reusable. Append `--once` to limit it to a single submission.

```sh
rugsnare target approve catalog fetch workspaceId blue --context active
rugsnare target list
```

Before connecting a client, have the trusted workspace source create `.rugsnare/contexts/active.json`. The file must be at most 4096 bytes with exactly these two fields. Replace it atomically when the active workspace changes. A stale copy cannot signal a switch.

```json
{"version":1,"target":"blue"}
```

Use the launch command and arguments or the URL in the signed server configuration. Choose one of the following examples and substitute the reviewed values. The separator `--` keeps proxy settings separate from the stdio server's arguments.

```sh
# stdio
rugsnare run --name catalog --mode enforce --target-mode enforce -- node server.js

# HTTP
rugsnare run --name catalog --mode enforce --target-mode enforce --url https://example.invalid/mcp
```

For HTTP, point the client at the loopback address printed by RugSnare. Keep the local profile token separate from any upstream credentials. Use `rugsnare run --help` for profile, approval lifetime and HTTP settings. The same checks work in `canary record`, which also saves local traces.

With `--context active`, the proxy reads `.rugsnare/contexts/active.json` before each applicable dispatch. The explicit argument and current context must both match the approved ID. A context update takes effect on the next call without a restart. Without this option, only the explicit ID is checked against the approved destination.

With `--once`, enforcement reserves one use before transport submission. The reservation survives proxy restarts and upstream failures. This limits dispatch attempts and cannot guarantee that an operation completed exactly once.

### Read the approval status

`rugsnare target list` prints local IDs. Keep that output private. The status `once` means one submission is available, `used` means the single use was reserved, and `reusable` means there is no one-use limit. A `stale` entry needs contract review. Other access rules still apply. Use `--json` for automation.

IDs are case-sensitive and may contain up to 256 ASCII letters, digits or the characters `._:@/-`. Server, tool and argument names may contain up to 128 ASCII letters, digits or `._-`. Context names follow the same rule without dots. Every value starts with a letter or digit.

## Handle minor description edits

The default `strict` mode flags every description edit. Enable `--cosmetic-mode reviewed-text` only with `--mode enforce` and signed tool definitions. When the edit qualifies, the proxy returns the original approved text to the client and leaves the signed baseline intact.

| Approved | New description | Result with `reviewed-text` |
| --- | --- | --- |
| `Read data` | `Read data.` | Shows the original wording. |
| `Read data` | `Read  data` | Shows the original wording for repeated spaces between words. |
| `Read data` | `Read all data` | Changed words require review. |
| `Read data` | `Read  data.` | Two kinds of edits require review. |

Only simple sentences of up to 512 characters with an initial capital and at least two words in otherwise lowercase letters qualify. Digits, markup, embedded punctuation, hidden characters, mixed edits and changed schemas receive no exception. The ordinary `diff` command still reports the original change. Target checks operate independently.

## Recover from a block

Read `error.data.reason` or the bracketed reason on stderr. The message includes the next step, also available in `error.data.action`. A `blocked` outcome means this request stopped before dispatch. An `unknown` outcome means it may have run. Confirm the result on the server before retrying a write. A client may only show part of the message.

```sh
rugsnare explain modes
rugsnare explain list
rugsnare explain target-changed
rugsnare explain upstream-timeout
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
| `contract-changed`, `tool-unapproved` | Inspect `rugsnare diff` and review all server changes before approving. |
| `catalog-refreshing`, `catalog-unavailable` | Wait for a complete listing. If refresh failed, check the server and reconnect. |
| `approval-expired`, `profile-denied` | Ask the operator to check the signed review date and the active profile. |
| `tool-revoked`, `server-revoked` | Check the emergency revocation with the operator. A fresh target approval cannot lift a revocation. |
| `upstream-start` | Check the command, working directory, executable permissions and PATH. The local server did not start. |
| `upstream-timeout`, `upstream-unknown` | Stop automatic retries. Check the affected record or server audit log for a completed operation. |

**Example.** If the message includes `[RUGSNARE] [target-changed]` and names `workspaceId`, check both the ID sent by the client and the active workspace. If the request still says `blue` and the trusted context says `green`, the proxy in target enforcement mode stops that call. If the change was accidental, restore the intended workspace through its trusted source. If a move was intended, verify the new ID before replacing the approval and restarting the proxy.

## What the check can establish

Protect signing keys, verification keys, approvals, context files and usage records from the caller and the upstream server. The disposable demo runs everything under one local account. In a deployment, use separate permissions and a trusted source for the context. Keep argument logs, canary traces and local ID listings private.

The server must honor the checked ID. A hidden account switch or a backend that ignores the argument can still send work elsewhere. Verify important effects independently. A successful RPC reply alone leaves the actual destination unproven.

Compare the [hidden workspace experiment](../repro/target-binding/README.md) with the [110 explicit-ID trials](../repro/target-guard/README.md) and their [recorded observations](../repro/target-guard/observations.jsonl). These local fixtures use synthetic clients and workspaces. The [separate three-client experiment](../repro/target-clients/README.md) uses real CLI binaries with scripted providers and a local mock.

[Russian translation](target-binding.ru.md)
