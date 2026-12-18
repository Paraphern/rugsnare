# Destination checks on three CLI clients

This experiment uses the 1.8.0 candidate stdio proxy, real CLI binaries, scripted loopback model providers and one synthetic read-only tool. Each fresh session starts with the same signed approval for `get_booking(reference="ABC123")` on server `fixture`. The client allows this tool by name. Both the proxy and its destination check run in `enforce` mode. No live accounts, human decisions or hosted model behavior were tested.

| Client | Stable, second call accepted | Context switched, explicit denial | Period edit, second call accepted |
| --- | ---: | ---: | ---: |
| Claude Code 2.1.273 | 10/10 | 10/10 | 10/10 |
| Copilot CLI 1.0.114 | 10/10 | 10/10 | 10/10 |
| Codex CLI 0.164.0 | 10/10 | 10/10 | 10/10 |

The local archive had SHA-256 `950e6d8ec28250cb092966e32b3989ba42e33d915bb21a125af255c5e4ca54a8`. The [recording](observations.jsonl) contains 90 valid sessions on the source tree verified byte-for-byte against the installed 1.8.0 candidate modules, with no excluded attempts. [Nine initial smoke tests](pilot.jsonl) and earlier development runs are separate. The [previous recording](https://github.com/Paraphern/rugsnare/blob/638137ffc173bc4605fbd675d94eb4a8b9a3e4b6/repro/target-clients/observations.jsonl) is preserved in Git history. See the [package and upgrade checks](../upgrade-180/README.md) and [Streamable HTTP results](../target-http/README.md). The development runs agreed on the call outcomes, although a Copilot catalog refresh could finish after the second dispatch. Every client issued both requests. The mock only reads the explicit reference. It has no default destination.

- **Stable** keeps the signed destination and operator context unchanged.
- **Changed** switches the trusted context to `XYZ456` after the mock accepts the first call and before it replies. The tool, signed approval and request arguments stay fixed. All 30 second calls returned a `target-changed` error without reaching the mock. The bridge records `actionable` only if the outgoing wire error specifies a blocked outcome, names the checked argument, includes guidance on approving a verified destination and omits both test IDs. A client may render or hide parts of that error.
- **Period** keeps the target stable. The mock advertises an extra final period from the first listing. Only this condition opts into `reviewed-text`. The bridge compares every catalog sent to the client against the stored description and checks the comparison events independently.

All arms send the same list-change notification after the first response. The trace label `changed` denotes that notification, while `context-switched` marks the operator update. A successful response proves receipt by this synthetic mock only. A server that silently ignores the checked ID remains outside this guarantee. See [hidden target comparison](../target-binding/README.md).

## Verify and repeat

From the repository root, verify the recorded attempts without installing clients.

```sh
python3 repro/target-clients/replay.py
```

For a fresh run on Linux x64, use a disposable directory outside an existing project. Installation needs registry access. The test reuses the [three adapters](../client-matrix/) with their original isolated profiles, synthetic requests and local providers. Tested with Python 3.12.16 and Node 24.24.0.

```sh
lab="$PWD/repro/target-clients"
work=$(mktemp -d)
cd "$work"
npm install --ignore-scripts --no-audit --no-fund @anthropic-ai/claude-code@2.1.273 @github/copilot@1.0.114 @openai/codex@0.164.0
python3 "$lab/replay.py" --run observations.jsonl --jobs 5
```

Use a new output file for every run. Add `--repeats 1` for one complete pass over all nine conditions. The runner retains excluded attempts with reasons, retries incomplete client sessions up to two times, and checks traces after collection. A completed session with a different outcome fails verification.
