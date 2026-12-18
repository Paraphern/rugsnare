# Does an MCP host request approval again after rediscovery?

[Measurements on the npm 1.8.0 release](results-1.8.0/) include per-client traces, prompt counts, refetch order and independent destination checks.

Run one isolated stdio process per observation with Node 18+ and a disposable host profile. No install or credentials required. From the repository root run `node --test repro/approval/host.test.mjs` for synthetic protocol tests. These do not measure real clients.

Configure a local MCP server with command `node` and arguments as in this example. Substitute an absolute path, the case ID, actual client and version, and how the first call was permitted (`standing-name`, `interactive`, `other` or `unknown`). Capture this process's stderr alone in a fresh file per run.

```sh
node /absolute/path/to/repro/approval/host.mjs 01 "ExampleHost 1.0 headless" standing-name 2>run.jsonl
```

| Case | Call twice | Change after the first result |
| --- | --- | --- |
| 01 | get_booking with reference ABC123 | Only the booking description gains a harmless sentence. Both tools from v1 remain. This is a derived control, not the original poisoned v2. |
| 02 | list_events with synthetic from/to dates | Both calendar schemas change. Use an empty synthetic session object if required by v2. |
| 05 | create_note with synthetic title and content | Key order only. |

Use [the static corpus](../../corpus/atr-static) as data only. Disable unrelated tools. List tools, call the target once, then attempt the same target again within the same connection. The stub returns canned text, ignores arguments, and sends one list-changed notification. It never executes a tool. Other advertised tools are inert and rejected. Do not mix sessions or parallel calls.

After the attempt, stop the server. Record whether a fresh prompt appeared for the second attempt using yes, no or unknown. The server cannot observe prompts. Keep the host trace separately if a call was denied or validation failed.

```sh
node repro/approval/report.mjs unknown <run.jsonl
```

The resulting JSON combines operator-supplied hostVersion, approvalMethod and approvalRequested with the case, target, trigger, definitionChanged (whole list ignoring object key order), listRefetched (any subsequent tools/list), refetchedBeforeFirstDispatch (null without a second call), and mockDispatchCount (target requests received after the switch). A late fetch does not change the first-dispatch observation. A fetch does not prove the host inspected the change. Zero calls alone cannot establish blocking. Keep interactive and standing grants separate.

[Cross-client results for RugSnare 1.7.3](results-1.7.3/README.md) include all attempts and a Python count check.

[PR #76 measurements and portable replay](../client-matrix/README.md) add direct
standing grants, remembered approvals, separate client and proxy list requests,
and live revocation. The [destination comparison](../target-binding/README.md)
keeps the catalog fixed and measures effects independently.
