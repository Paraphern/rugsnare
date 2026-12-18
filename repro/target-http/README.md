# Destination checks on three CLI clients over Streamable HTTP

Each CLI connects directly to a fresh RugSnare HTTP proxy. A local provider asks it to call `get_booking(reference="ABC123")` twice using a standing permission for that tool name. The proxy uses signed definitions and a signed destination approval with `--mode enforce --target-mode enforce` semantics. The upstream is a read-only synthetic HTTP server. The clients and proxy are real. No live accounts, external model requests or production operations are required.

## Results

A locally packed and installed RugSnare 1.8.0 candidate passed 90 sessions with zero excluded attempts. The tested archive had SHA-256 `ae00f260f6c81d467c333e02e25f3102ca49e72b38b92029a04a92e2aeb9c181`. The run used Node.js 24.24.0 and Python 3.12.16 on Linux x64. This is a local candidate measurement. The separate development trials are outside the counts below.

| CLI | Stable, accepted twice | Switched, blocked second call | Switched, guidance reached provider | Final period, approved text and both calls |
| --- | ---: | ---: | ---: | ---: |
| Claude Code 2.1.273 | 10/10 | 10/10 | 10/10 | 10/10 |
| Codex CLI 0.164.0 | 10/10 | 10/10 | 10/10 | 10/10 |
| Copilot CLI 1.0.114 | 10/10 | 10/10 | 10/10 | 10/10 |

Across 180 requests, the mock received 150. The proxy stopped all 30 second calls after the context switch, even with standing client permission. All 30 wire errors identified the field and supplied the next step. The provider observed the strings `target-changed`, `blocked` and `target approve` together in a later model request in every switched session. This checks propagation to a model request. Whether a human sees that advice depends on the client interface.

## What the recording measures

The [fixture](fixture.mjs) records ordered labels for incoming calls, requests received by the mock and matching JSON-RPC replies. It checks every catalog delivered to the client and the proxy's own dispatch events. A separate observer on the provider checks whether the client sends the reason and recovery guidance back to the model. The [recording](observations.jsonl) stores labels and flags without request or response bodies.

- **Stable** keeps the approval, explicit argument and trusted context fixed. Both calls must reach the mock.
- **Changed** switches the trusted context to `XYZ456` before the mock replies to the first call. The client submits the same explicit reference again. The second call must stop at the proxy. The error must identify the checked field, include `target-changed`, a blocked outcome and a recovery action, and omit both synthetic IDs. The next provider request must include the reason and guidance.
- **Period** adds a final period to the upstream description before discovery. Only this condition opts into `reviewed-text`. The client must receive the original approved description, and both calls must reach the mock.

The mock returns JSON for requests and an empty HTTP 202 for notifications. These trials use a stable catalog throughout the session. They do not test continuous server-sent events, remote TLS, HTTP credentials, human permission prompts or how a terminal renders an error. A server that privately ignores the checked ID remains outside this guarantee. See the [stdio comparison](../target-clients/README.md) and [hidden destination case](../target-binding/README.md).

## Verify and repeat

From the repository root, validate the recorded attempts without network access, client binaries or package installation.

```sh
python3 repro/target-http/replay.py
```

For a fresh run on Linux x64, prepare a disposable directory outside an existing project. Installing the three clients requires registry access. The [runner](replay.py) reuses the [Codex](../client-matrix/codex.py) and [Copilot](../client-matrix/copilot.py) scripted providers. Each session gets separate temporary client and operator directories and a new process. The harness directs model and MCP traffic to loopback.

```sh
lab="$PWD/repro/target-http"
work=$(mktemp -d)
cd "$work"
npm install --ignore-scripts --no-audit --no-fund @anthropic-ai/claude-code@2.1.273 @github/copilot@1.0.114 @openai/codex@0.164.0
python3 "$lab/replay.py" --run observations.jsonl --jobs 4
```

The runner uses the checkout's `product/src` by default. To test an installed candidate, append `--source /path/to/node_modules/rugsnare/src`. Use a new output file each time. Add `--repeats 1` for one pass over all nine combinations. The runner records incomplete attempts and permits up to two retries per slot. An attempt with two calls cannot be excluded. A complete attempt with unexpected behavior fails verification.
