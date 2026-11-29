# @netlify/mcp (Netlify)

npm 42,748 installs/week. Verified window 1.14.0 -> 1.18.0 (58 findings over 24 scanned versions; only three GitHub releases exist, 1.16.0+).

The nine tools are routers: a `selectSchema` union of operation branches, and the tool description enumerates the operation list the model reads. Operation-set changes are surface changes.

**1.15.1 (patch, no GitHub release at all)** - exactly 8 tools, exactly one change each: `required: ["operation","params"]` -> `["operation"]` in every operation branch. With the required arrays removed, schemas are byte-identical (verified mechanically).

**1.16.0 (2026-09-25)** - `netlify-team-services-reader` gained a `get-team-env-vars` operation branch (`teamId` required, optional `envVarKey`) and the description entry. A new data channel - team environment variables - attached to a read-only tool. Release notes cover OAuth only; the adding commit ("Add team-level env var read tool", Sep 3) has no conventional-commit prefix, so the generated changelog skipped it.

**1.18.0 (2026-10-07)** - `initialize-database` moved from `netlify-extension-services-updater` (write) to `netlify-extension-services-reader` (read-only), in both union and description. PR [#61](https://github.com/netlify/netlify-mcp/pull/61) documents that the operation returns setup steps and provisions nothing (genuinely read-only) and that the misleading grouped-surface name was kept deliberately to avoid breaking grouped callers. Release notes do not mention the move.

Per-client surfaces: per PR [#60](https://github.com/netlify/netlify-mcp/pull/60), clients with an `openai-mcp` user agent get 21 granular tools; everyone else gets the 9 grouped routers. Documented - but a pin taken by one client does not cover what another client sees.

**Re-graded with rugsnare 1.3.0 (2026-10-12)** - the patch-loosening now grades explicitly: 1.15.0 -> 1.15.1 = 8 LOOSENED (the `params` requirement dropped in every operation branch). The 1.18.0 move is now visible from both sides with WAS/NOW operation lists: reader gains `initialize-database` (BREAKING), updater loses it (BREAKING). Third finding at 1.18.0: `netlify-coding-rules` BREAKING (schema-level, previously lumped into the router wave). Current npm keeps 6 versions in the window; the 24-version chain of the original pass included since-unpublished prereleases.

**Repro**

```bash
mkdir nm && cd nm && npm init -y
# mcp.json: {"mcpServers":{"netlify":{"command":"node","args":["node_modules/@netlify/mcp/dist/netlify-mcp.js"]}}}
npm i @netlify/mcp@1.15.0 && npx rugsnare scan --config mcp.json
npm i @netlify/mcp@1.16.0 && npx rugsnare diff --config mcp.json   # 9 findings, exit 1
```

Last verified 2026-10-12 (1.3.0 re-run).

**Full-history window 1.6.0 -> 1.19.0 (2026-10-18, rugsnare 1.4.3): 13 findings - 100% tool turnover.** Tools 3 -> 10. Every pinned tool GONE (`call-netlify-apis`, `get-netlify-api-context`, `get-netlify-coding-context` - the generic API-router surface was retired) and 10 NEW grouped-surface tools appeared (`netlify-deploy-services-reader/updater`, `netlify-project-services-reader/updater`, `netlify-team-services-reader`, `netlify-user-services-reader`, `netlify-extension-services-reader/updater`, `netlify-observability-services-reader`, `netlify-coding-rules`). An agent configured against 1.6.0 loses its entire tool surface on upgrade - the strongest one-window turnover in the corpus. Rugsnare's floating-version check also fires on this window: `[rugsnare] WARNING: pins were taken against @netlify/mcp@1.6.0, current install is @netlify/mcp@1.19.0`. (1.6.0 is the first version whose tarball actually contains `dist/openapi-external.json` - 1.1.0-1.4.0 shipped without it and crash at boot; 1.19.0 fetches the spec from the network at startup.)

Last verified 2026-10-18 (1.4.3 full-history window).

**Corrected 2026-10-26** - the pins-dir snapshots for 1.18.0 and 1.20.0 (automation re-pin of 2026-10-24) carried a `netlify-coding-rules` entry byte-identical to the 1.14.0 one (no `reference` property), while the code has unconditionally added `reference` at registration since 1.18.0: stale-tool artifact of a dirty stand, caught by the HISTOR field-level cross-check ([modelcontextprotocol#3431](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3431#issuecomment-6416860082)). Re-pinned from clean stands: both carry `netlify-coding-rules` with the `reference` property (1.18.0 = 9 tools, 1.20.0 = 10). Clean 1.14.0 -> 1.20.0 diff (rugsnare 1.4.3): **10 findings**, including the `initialize-database` move (reader gains it BREAKING, updater loses it BREAKING) and NEW `netlify-observability-services-reader`. The 1.19.0 snapshot was already clean (reference + 21 topics, matching its code).

## 2026-11-29 watch

RugSnare 1.4.3 found **1** changes between fresh installs of `1.21.0` and `1.22.1`, and **10** findings against the archived `1.14.0` baseline. [Latest capture](../../audits/drift-watch/pins/netlify@1.22.1.json). [Corpus report](../../audits/drift-watch/2026-11-29.md).
