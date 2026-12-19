# Restura #1504 · Descriptor identity and change grading

[Issue](https://github.com/dipjyotimetia/restura/issues/1504) · [Reproduction steps](./README.md) · [Measurement script](./probe.mjs)

The two checks answer different questions. One compares a SHA-256 digest of the full descriptor returned by [Restura’s normalizer](https://github.com/dipjyotimetia/restura/blob/b58d5e4be7726362f49e698450b88fd4a346bcd6/shared/protocol/mcp-tool-descriptor.ts). The other uses [RugSnare](https://github.com/Paraphern/rugsnare) 1.8.0 to grade changes to a synthetic tool.

| Change | Normalized digest changed | Semantic result |
| --- | --- | --- |
| Unchanged or reordered object properties | No | UNCHANGED |
| Description edit | Yes | DRIFT / COSMETIC |
| Required input added or output type changed | Yes | DRIFT / BREAKING |
| Effective annotation change | Yes | DRIFT / ANNOTATION |
| Explicit default `readOnlyHint: false` | Yes | UNCHANGED |
| Top-level title edit | Yes | UNCHANGED |

A distinction between identity and compatibility matters when choosing which changes require review. The grade alone cannot establish malicious intent. The checks use synthetic descriptors, with no live MCP server or agent calls.

## Historical test scope

On 19 December 2026 a separate experimental implementation passed 14 standalone tests. Its adaptation to Restura at `b58d5e4` passed 22 Vitest tests, included in 313 passing tests across the selected MCP files. All six `verify:changed` checks passed. The full static validation stopped at a tooling check that required Git history missing from the source archive (369/370 tooling tests passed).

Those counts apply to the historical prototype only. The standalone implementation and its tests are no longer part of this public experiment. The comparison above remains reproducible. No connection-scoped pin store, reconnect or list-change handling, agent enforcement, production integration or full product validation was demonstrated.
