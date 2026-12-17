# MCP rediscovery across three CLI clients · RugSnare 1.7.3

17 December 2026 · [Observations](observations.csv) · [Check the totals](check.py) · [Replay fixtures](../README.md)

After a description or schema change, **0 of 120** second calls reached the synthetic server through the enforcing stdio proxy. All **60 of 60** key-order controls reached it. Without the proxy, after the terminal driver accepted each one-time request, the server received the second call in **90 of 90** valid sessions. This measures delivery under these configurations. It does not show that an interactive approval was silently reused.

## Second calls received by the server

Each cell represents ten fresh sessions. The three numbers in each row correspond to isolated description drift, schema drift and a key-order control.

| Client | Approval and route | 01 booking | 02 calendar | 05 notes |
| --- | --- | ---: | ---: | ---: |
| Claude Code 2.1.273 | Direct, one-time | 10 | 10 | 10 |
| Claude Code 2.1.273 | Proxy, one-time | 0 | 0 | 10 |
| Claude Code 2.1.273 | Proxy, standing | 0 | 0 | 10 |
| Copilot CLI 1.0.114 | Direct, one-time | 10 | 10 | 10 |
| Copilot CLI 1.0.114 | Proxy, one-time | 0 | 0 | 10 |
| Copilot CLI 1.0.114 | Proxy, standing | 0 | 0 | 10 |
| Codex CLI 0.164.0 | Direct, one-time | 10 | 10 | 10 |
| Codex CLI 0.164.0 | Proxy, one-time | 0 | 0 | 10 |
| Codex CLI 0.164.0 | Proxy, standing | 0 | 0 | 10 |

## Where the second request stopped

- The proxy logged quarantine in all 120 changed cases. It recorded 81 explicit call denials, 40 each for Claude Code and Codex CLI and one for Copilot CLI (standing, calendar, trial 7).
- In 20 interactive Copilot cases the client reported the tool was unavailable. In 19 standing Copilot cases the next model request omitted the target, so the scripted provider issued no second call. Counting these 39 as proxy call denials would overstate the result.
- Directly connected Claude Code and Copilot CLI requested the list again before dispatch in 30/30 sessions each. Codex CLI did so in 0/30. With the proxy the upstream server observed a fresh list request in 180/180 sessions. The upstream trace alone cannot identify which requests the client initiated.
- All direct sessions recorded two one-time approval inputs, including the 30 controls. The prompt by itself does not establish drift detection. With the proxy, Claude and Codex recorded two inputs in each interactive trial. Copilot recorded one in 19 changed trials and two in one (calendar, trial 10). All proxied interactive controls recorded two. Inputs count terminal actions, not independent proof of a client's internal authorization decisions.

## Protocol and scope

Linux x64, Node 24.24.0, [release source](https://github.com/Paraphern/rugsnare/tree/1c398a4cff59eec01e5280af65f14d938934c43c). The local product source used for testing matched the extracted npm 1.7.3 source. Real CLI binaries used local scripted API responses and a local stdio stub. No hosted model decisions, actual bookings, calendar writes or note storage were involved.

1. Use a disposable profile and one connection per trial. Follow the [server instructions](../README.md). For direct mode (d), connect the client to the stub. For proxy modes (pi and ps), preapprove the v1 definitions in an isolated pin store and launch the stub through `rugsnare run --name replay --mode enforce --fail-closed -- node /absolute/path/to/host.mjs PAIR "CLIENT VERSION" METHOD`. Replace the upper-case arguments. Capture stub stderr separately from proxy events.
2. In d and pi, select Allow once whenever the target prompt appears. Codex uses explicit prompt mode. In ps, grant only the target by name in headless mode. The experiment has no direct standing-grant arm.
3. Issue a first call, wait for the canned response and the stub's list-changed notification, then request the same target again. The provider waited 450 ms on the second model request. This is not a fixed notification-to-dispatch interval. For calendar calls supply an empty session object when the refreshed schema requires it. The stub counts requests without validating arguments.
4. Interactive replay requests the original name even after removal. Standing replay follows the available inventory. Record the terminal actions, the server's last snapshot and proxy events. Run `python3 check.py` in this directory to validate counts from the CSV. This checks recorded data, not a live replay.

## Attempt accounting

301 attempts yielded 270 valid sessions. The CSV retains 31 excluded attempts. Copilot reported a catalog change before the initial successful call in 26 attempts. Two had no baseline and two ended with unfinished terminal interaction. One Claude auxiliary model request consumed a scripted turn. Retry only the affected slot. Copilot retries allowed 1.5 seconds before the initial scripted call. The final notes retry also delayed terminal input by 600 ms. The Claude driver was adjusted to ignore tool-free auxiliary requests. These retries and concurrent execution limit timing comparisons.

The CSV uses pair IDs from the fixture set. Trial numbers restart in each client, pair and mode. Attempt orders retries within a trial. Blank prompts indicate headless operation. Refetch measures a post-change upstream list request, before_dispatch records its ordering relative to a second call and is blank without that call. Quarantine and denial are event presence flags. Dispatch counts requests after the switch. Excluded rows are diagnostic only. The public dataset omits raw terminal histories and profile data.

These are repeated observations on fixed versions and synthetic inputs. They do not measure silent backend changes, other transports, human choices or population-wide detection rates.
