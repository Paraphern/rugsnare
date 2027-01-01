# Independent verification: stable 1.8.0

24 December 2026 · [RugSnare](https://github.com/Paraphern/rugsnare) · [Release 1.8.0](https://github.com/Paraphern/rugsnare/releases/tag/v1.8.0) · Apache-2.0

This page separates a reproducible installation and offline compatibility demonstration, maintainer-run measurements, independent evidence, and the still-open request for a team pilot. It does not claim certification or production adoption.

## Verify the published package and try the offline example

1. Follow [release verification](release-verification-1.8.0.md) in a temporary directory. Verify the archive digest before installation, install without lifecycle scripts, and record the CLI version. Stop if the digest or version does not match.
2. Use the three JSON files from the [release-pinned synthetic example](https://github.com/Paraphern/rugsnare/tree/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0/repro/client-impact). See its [instructions and expected results](https://github.com/Paraphern/rugsnare/blob/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0/repro/client-impact/README.md).
3. From the temporary installation, run the installed CLI's `impact` command with the reviewed catalog, candidate catalog and examples, in that order. This compares saved JSON offline; no service, credentials, actual tool invocation or hosted model is needed.
4. Expect exit 1 for the published example: two examples are compatible and two demonstrate compatibility concerns. For the documented clean control, use the reviewed catalog on both sides and only the two unchanged examples. Record observed and expected outcomes separately. Unknown schema constraints remain unknown, not safe.

The archive SHA-256 is `30256ed8aeeba989e30a828b45f6afbbd7706a703074aa728994c1f93fb04eca`. See [source commit](https://github.com/Paraphern/rugsnare/commit/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0) and [provenance](https://search.sigstore.dev/?logIndex=4460510488). The normal project test count is 688 for this release. The offline example checks declared compatibility, not actual backend behavior.

### Maintainer verification on 24 December 2026

A clean temporary install from the official npm registry with an empty npm cache and lifecycle scripts disabled matched the published SHA-256 and reported version 1.8.0. With Node.js 24.24.0 and npm 11.21.3, the release-pinned offline example exited 1 (two compatible, two breaking); the unchanged control exited 0 (two compatible). No server or model was launched. This is a new maintainer-side smoke check, not an independent pilot. npm emitted a warning about the environment's deprecated `http-proxy` config; the download, digest check and installation all succeeded.

## Published evidence for 1.8.0

The [client trial report](../repro/approval/results-1.8.0/README.md) records 540 completed sessions and 180 additional target-binding sessions, using real Claude Code, Codex CLI and Copilot CLI programs with scripted local providers and inert receivers. These are maintainer-run measurements, not human decisions or hosted model tests. Counts below are separate subsets of the published [summary CSV](../repro/approval/results-1.8.0/summary.csv).

| Condition | Completed sessions | Observed requests received by the inert mock | Notes |
| --- | ---: | ---: | --- |
| Changed definition, enforce proxy | 120 | 0 second calls | 120 quarantines; 82 explicit denials and 38 sessions without a second request |
| Key-order control, enforce proxy | 60 | 60 second calls | No quarantines or denials |
| Local revocation, enforce proxy | 90 | 0 second calls | 90 explicit denials |
| Paired revocation controls | 90 | 90 second calls | Unchanged policy |

These results refer to the recorded configurations. They are not a generic attack-prevention rate. A hidden change in implementation can preserve metadata; lack of a request does not prove a denial; a transport response does not prove the actual remote effect. Destination enforcement and minor reviewed-text tolerance are opt-in. The [full report](../repro/approval/results-1.8.0/README.md) lists its exclusions and verification method.

For SAF-MCP, see the [existing candidate mapping](SAF-T1201.md) and [request for registry review](https://github.com/secure-agentic-framework/saf-mcp/issues/248#issuecomment-8033562848). The historical 1.7.0 mapping remains versioned and is not promoted by this page. The 1.8.0 observations above are supplemental evidence, not a validated registry entry.

## External evidence: what was actually used

| Source | Evidence | Not established |
| --- | --- | --- |
| [Meta research artifact](https://github.com/facebookresearch/mcp-tool-authorization/blob/a5e87b8dd298661d53a2495b6d21b6f10a0e6120/NOTICE.md#L167-L179) | Identifies the 1.6.0 source replayed in the [preprint](https://arxiv.org/html/2612.25397#S6.T8); see [maintainer interpretation](research/meta-replay-2026-12.md). | Results for 1.8.0, certification or a production installation. |
| [HISTOR signed observation](https://histor.modelmarket.dev/api/v1/labels/urn:uuid:97172d3e-40c0-4aee-90da-30a916dfa3b2) | Reported independent launch and two-tool hash comparison for 1.6.1; [discussion](https://github.com/Paraphern/rugsnare/issues/25#issuecomment-7269660432). | Current-release proxy behavior. |
| [KyttoMCP regression](https://github.com/heyitsjakub/KyttoMCP/blob/f5220d2e160b78dfe9332f513a3e16da8d3f7dee/macos/KyttoCore/Tests/KyttoCoreTests/ContractGuardCorpusTests.swift#L5-L43) | Third-party test uses the key-order fixture. | Installation or use of the CLI or proxy. |
| [StillOS reconciliation](https://github.com/StillOSdev/mcp-census-server/blob/70f65211289ed36a831e28eadb5ad6e13f7c7db5/RECONCILIATION-RUGSNARE.md#L33-L37) | Third party compared 65 version pairs across 9 of 22 corpus packages. | Current-release runtime integration. |

Other upstream acknowledgements are recorded in the [external findings log](external-findings-2026-12-07.md). Neither acknowledgements, inclusion in directories, nor proposed patches are installations.

## Pilot: independently review an upgrade

Use [the existing pilot issue](https://github.com/Paraphern/rugsnare/issues/62) rather than creating duplicate requests. A qualifying pilot is a team outside the maintainer's project that checks an upgrade of a server it is authorized to operate, using complete saved catalogs and sanitized, synthetic request/response examples. Start offline; do not share secrets or actual customer payloads.

Record:
- CLI version and verified archive digest; server version pair and discovery scope.
- Whether the two catalogs are complete; examples selected before comparing.
- Expected and observed compatibility classification; any unknowns, false positives and errors.
- The resulting review decision and whether the team chose to adopt the CLI/CI check. Share only a public, consented reference if available.

A report from the maintainer is not an independent pilot. A merged upstream fixture is not a deployed product. An independent report may disagree; keep the discrepancy and reproduction context. Production integration and independently observed 1.8.0 results are still open goals.

## Next release

[Roadmap](runtime-access-roadmap.md) · [Review #79](https://github.com/Paraphern/rugsnare/pull/79) · [RC1 review #80](https://github.com/Paraphern/rugsnare/pull/80). Review branches are not stable releases; no release or policy change is necessary to use this guide.
