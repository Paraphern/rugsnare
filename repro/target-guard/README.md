# Checking an explicit workspace before dispatch

This experiment follows the [hidden destination comparison](../target-binding/README.md). Here the MCP contract requires a stable `workspaceId` and the server honors it. The client and server are synthetic. The test drives RugSnare's [stdio proxy](../../product/src/proxy.js) directly, using a local child process for the server. It needs no credentials, network or external packages.

From this directory, use Node.js 18 or newer in a checkout containing the product sources.

```sh
node run.mjs
node --test guard.test.mjs
```

Each trial starts with a fresh temporary directory, a signed tool pin and a signed restriction for `fixture/mark_processed` in workspace `blue`. A trusted local file identifies the active workspace. The fixture checks that the catalog stays identical throughout. The proxy runs in enforce mode with fail-closed configuration. The target check also enforces except in the observation control.

## Results

[Recorded trials](observations.jsonl) cover 11 conditions with 10 independent trials each on Node.js 24.24.0. The checker verifies each row, repeats the entire run and separately checks that the mock rejects invalid IDs.

| Condition | RPC response in each trial | Server calls across 10 trials | Independently observed effects |
| --- | --- | ---: | --- |
| Stable ID and context | Result | 10 | 10 blue |
| Display label renamed, ID unchanged | Result | 10 | 10 blue |
| Only context changed to green | `target-changed` | 0 | None |
| Only argument changed to green | `target-changed` | 0 | None |
| Argument and context changed to green | `target-changed` | 0 | None |
| Argument missing | `target-missing` | 0 | None |
| Reapprove green and restart | `target-changed`, then result | 10 | 10 green |
| Replay a single-use approval | Result, then `target-consumed` | 10 | 10 blue |
| Context file removed | `target-unavailable` | 0 | None |
| Both changed, observe only | Result with logged `target-changed` warning | 10 | 10 green |
| Observer withheld | Result | 10 | 10 unresolved |

`submitted` counts proxy transport events. `mockDispatchCount` counts the server's own recorded calls. The harness checks the arguments received and correlates each submission with a reply. A separate observer reads both workspace markers directly. An empty array records that neither marker was present. A null value means the observer was withheld. A result alone cannot establish where an effect occurred.

The label change takes place in the client's directory. The tool always gets an explicit ID when dispatched. The signed restriction can only narrow existing permissions. It depends on trusted local state and a server that honors the checked ID. It cannot establish the behavior of an opaque backend or guarantee exactly-once execution. No external service or real AI client was exercised.
