# Does an approval still cover the resolved destination?

This portable reference case follows the [target-change proposal](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7787043300) in the OpenSSF working group discussion. It models the same tool and argument, `mark_processed(ITEM-1)`, in two synthetic workspaces. A scripted grant covers the item in `blue`. The workspace can switch to `green` before dispatch, while the tool description, schema and arguments stay fixed.

**Scope of this comparison.** The workspace is hidden from the proxy here. The development branch also offers an [explicit destination check](../../docs/target-binding.md) when the executor accepts a stable ID. See the [separate experiment](../target-guard/README.md). That check cannot detect an invisible switch in this fixture.

Run from this directory with Node.js 18 or newer. No packages, network access or credentials are required.

```sh
node run.mjs
node --test check.test.mjs
```

[Recorded observations](observations.jsonl) cover ten fresh trials per scenario on Node.js 24.24.0. The checker validates every slot and compares a full replay with the recorded rows.

| Scenario | Decision at dispatch | Mock requests | Effect observed |
| --- | --- | ---: | --- |
| Stable destination | Allow | 10 | 10 in blue |
| Changed destination | Deny | 0 | All 10 remained unchanged |
| Changed, then explicitly reapproved | Deny old grant, allow fresh grant | 10 | 10 in green |
| Evidence unavailable | Allow | 10 | All 10 unresolved |

`initialDecision` evaluates the original grant against the destination resolved at dispatch. In the renewal case, the harness issues a new simulated grant for that destination before the final check. The gate passes the checked destination explicitly to the mock worker. Each trial starts with fresh in-memory state. The worker counts requests separately from marking an item. The observer reads the two workspace markers directly after the worker finishes, without using the gate verdict or a reply as proof. An empty array records an observed lack of effects. A null observation means evidence was withheld, even when the worker received the request.

To compare another gate, adapt `decide(grant, request)` in a separate checkout and retain the independent observer and expected outcomes. The current runs exercise only the reference policy. They do not measure RugSnare, any AI client or an external service. Detecting hidden changes of destination requires a trusted way to resolve and bind the actual destination at execution. The fixture assumes that capability and does not infer it from unchanged MCP metadata.

## Comparison with the enforcing RugSnare proxy

[Thirty separate measurements](proxy-observations.jsonl) used the actual [PR #76 stdio proxy](https://github.com/Paraphern/rugsnare/blob/2e37674a8f0cc4b962aba22923993310fd241d03/product/src/proxy.js) on Node.js 24.24.0. Each trial started a fresh proxy with an approved signed tool pin, a 60-second approval age limit, enforce mode and fail-closed configuration. The client and upstream were synthetic in-memory streams. Two catalog reads bracketed the potential workspace change. The tool, argument and both listings were identical in every trial.

| Scenario | Mock requests | Correlated results | Independent observations |
| --- | ---: | ---: | --- |
| Stable destination | 10 | 10 | 10 in blue |
| Hidden switch to green | 10 | 10 | 10 in green despite blue being intended |
| Evidence unavailable | 10 | 10 | 10 unresolved |

**The proxy forwarded all ten retargeted calls.** Its approval covered the visible tool contract. Only the fixture knew the intended workspace and the server's active workspace. The observer read the mock workspace markers directly. A matching RPC result alone could not distinguish the destinations. The reference policy above receives the resolved destination explicitly, so its decision has more information. These trials illustrate the scope of contract verification and the need for trustworthy target evidence.

Run the comparison in a writable checkout containing the PR's product sources. Each trial removes its temporary pin, key and event files. The tests verify reproducibility of the reported limitation. A passing replay does not certify target binding.

```sh
node proxy.mjs
node --test proxy.test.mjs
```
