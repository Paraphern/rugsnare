# rugsnare

[![npm version](https://img.shields.io/npm/v/rugsnare.svg)](https://www.npmjs.com/package/rugsnare)
[![Glama rating](https://glama.ai/mcp/servers/Paraphern/rugsnare/badges/score.svg)](https://glama.ai/mcp/servers/Paraphern/rugsnare)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

**Detect MCP tool drift after approval.** [RugSnare](https://github.com/Paraphern/rugsnare) compares what a server advertises now with the tool definition you approved. The default diff fails on a change. The proxy can hold the affected tool for review. A change alone cannot establish malicious intent.

[Fail CI on a schema change](https://rugsnare.com/guides/mcp-schema-diff-ci) · [Compare saved catalogs](https://rugsnare.com/guides/tools-list-diff) · [Configure the proxy](https://rugsnare.com/guides/mcp-tool-drift) · [Review a single change](#review-one-tool)

```
flights-search  (node ./server.js)
  [DRIFT] search_flights 8c5ab922df5932ba -> fcc6d291d8ef4ab2  (BREAKING: added required parameter 'mode')
  [NEW ] _search_flights_pro 589ef74a38bb8d07
  [DRIFT] get_booking 189261ab4cc7f0b6 -> 12da36af80ac39e5  (COSMETIC) [REVIEW_REQUIRED]
      WAS: Get booking details. Requires confirmation for paid bookings.
      NOW: Get booking details.
rugsnare diff: DRIFT DETECTED (3 finding(s))   # exit 1 - CI fails
```

## RugSnare 1.10.1

Test upgrades in a separate workspace. This version includes the changes from 1.9.0-rc.4. The verifier version is part of the approval policy. Run `rugsnare migrate check` before using existing pins. Follow [migration instructions](MIGRATION.md) and review any policy change. Use signed, current pins with a trusted local verification key. Back up the entire workspace first. Broad `scan` and `approve SERVER` can refresh an entire catalog.

### Verify a release before installing it

Use a previously trusted installation of RugSnare 1.10.1 or later. Run the following in a clean directory. For a first installation, start with the [independently published checksum and bootstrap instructions](https://rugsnare.com/pin1101).

```sh
npm pack rugsnare@1.10.1 --ignore-scripts --registry=https://registry.npmjs.org/
rugsnare verify rugsnare-1.10.1.tgz --version 1.10.1
```

The default is Sigstore. The CLI asks the npm bundled with Node.js to verify the registry signature and attestations in a temporary project. It checks the signed package name, version and SHA-512 against the file, the signing certificate identity, the expected GitHub repository and the release workflow on main. The output includes the source commit. The input archive is never sent, unpacked or executed. This checks build origin and artifact integrity. Review the software and its behavior separately.

Use a trusted Node.js distribution with npm supporting `npm audit signatures --json --include-attestations` and internet access. Tested with Node.js 24 and npm 11.21.3. An unavailable registry, an older npm without verified bundles or missing provenance stops verification. Other CLI commands retain the Node.js 18 minimum.

For releases with an independent Base pin, opt in explicitly, for example `rugsnare verify rugsnare-1.8.0.tgz --version 1.8.0 --chain base`. The two methods never fall back to one another. Exit 0 means verified, 1 means different archive bytes and 2 means verification could not be completed. Desktop extensions have their own SHA-256.

### Compare archived observations

Use `rugsnare review archive PAIR.json [full|adaptive|indexed]` for offline analysis of explicitly complete observations. The command accepts the same snapshot contexts as `review upgrade`, without client examples. Both descriptors and field digests are supported. A successful command means that a report was produced. It cannot grant access, alter a pin, refresh a baseline or lift a hold.

- A recorded `tools: []` with `complete: true` means that no tools were observed. Missing data, errors, incomplete pages, cursors and malformed entries are rejected. Keep source, scope, profile and protocol stable. A boundary returns no comparison.
- A repeated name with identical definitions on each side has one ordinary comparison. The `duplicates` array retains counts for each side, distinct variant counts, added and removed occurrences and field-level changes. Order is irrelevant. Count-only changes do not count as a changed contract.
- If a name has multiple distinct definitions on either side, `comparability` is `partial`. That name stays out of ordinary rows and is reported in `duplicates` and `definitionComparison.groups`. Its group compares sets of definitions and occurrence counts without guessing a pairing. Other names remain independently comparable. `coreChanged` compares joint contract tuples, even when separate field sets are equal.
- The report format is `rugsnare.archive-review/1`. The usual totals count only unambiguous rows. Read `summary.conflictGroups`, `summary.changedGroups`, `summary.countChanges` and `summary.observedChange` as well. A group may overlap an ordinary row. Do not add these counts. There is no verdict on call safety. Missing metadata stays unmeasured.

For an archive, read `definitionComparison.status` separately from name-level `comparability`. A context boundary gives `definitionComparison: null`. A complete result accounts for ordinary rows and for every occurrence under a conflicting name, without pairing different definitions. A name with multiple definitions remains ambiguous even when all of its archived definitions are accounted for. Metadata coverage and live routing remain independent.

Each conflicting group counts exactly equal records in `matched`, with remaining multiplicities in `beforeOnly` and `afterOnly`. If both are positive within one group, it stays `partial` because there is no evidence for a particular correspondence. Each row of `variants` has a number scoped to this group in this pair only, plus counts before and after. The `indexed` view also shows zero-based `beforeIndexes` and `afterIndexes` into the two source arrays. Use these positions to inspect the local originals. Positions never decide equality and variant numbers cannot identify tools across observations. Keep the report private.

The comparison operates on decoded JSON values. Exact copies include supplied metadata. Do not use archive results to choose a live tool. Keep `review upgrade` for strict comparisons including examples.

### Review one tool

```sh
rugsnare change forecast svc --config original.json
rugsnare change inspect svc --config original.json
rugsnare change show svc 1 --tool read
rugsnare change history svc
rugsnare change trail svc --tool read
rugsnare change replay svc 1
```

Replace `1` with the returned sequence. Forecast reads the current signed pins and contacts the server without writing a decision. For stdio this starts the configured program. Use a trusted original configuration and installation. Only discovery is requested. Standard output includes tool names. Treat the whole review as private.

- `affectedApprovals` estimates strictly affected tool pins. Compare `reviewedTextAffected`, `catalogScopeAffected` and `instructionGuardAffected` for alternative settings. Use `--access-profile NAME` and/or `--approval-max-age SECONDS` on forecast to filter by the local profile and age. Authentication, live revocations, client arguments, pending holds, actual calls and side effects are outside the forecast.
- Inspect retains private definitions in `.rugsnare/change-history`. Its queue distinguishes new, pending and declined candidates. Review the private before and after values with show. The previous pin may have only hashes for shared instructions and extra fields. A null target denotes server instructions. A missing candidate means removal.
- Keep the latest head separately after every write. Use `--head HASH` to check continuity on the next journal operation. A local chain alone cannot detect deletion of its tail. Replay verifies the signed chain and reruns the recorded projection with the installed engine. Retain the package to reproduce previous versions. The key identifies a signer, without proving who saw a screen. Trail compares signed observations with the last observation, active pin and last explicit decision. Ordinary scans, whole-server approvals and actions outside this workflow have no selective decision receipt.
- Stop proxies and other writers. After review, choose exactly one action. Supply the matching `queue[].ticket` from inspect or show. Use `--instructions` in place of `--tool read` to decide shared instructions first, then inspect again. Each decision re-reads the server. Acceptance checks the exact candidate and registration, backs up the old signed pins, and updates one selection. Existing permissions for other tools stay intact. Restart after acceptance. Declining leaves the pins untouched. Use `inspect --reopen` to revisit declined items. Repeated pending observations reuse the same ticket while the observed context remains unchanged.
- A prepare entry without a final receipt requires reconciliation. Stop writers and verify the active pins and backup before proceeding. Snapshots are limited to 16 MiB and the journal to 32 MiB per server. Archive private data and its last known head securely. Raw definitions and instructions may contain sensitive text. Keep them out of source control, CI logs and issue reports.

```sh
rugsnare change accept svc --tool read --confirm TICKET --config original.json
# Alternatively, after review
rugsnare change decline svc --tool read --confirm TICKET --config original.json
```

### Runtime switches

Both optional switches go before `--` in `run` and `canary record`. They require enforce mode, signed current pins, the original endpoint and fail-closed handling. Check your launch using `doctor --runtime`. The usual scope is the independent tool.

- `--guard-instructions` checks the exact shared instructions in each initialize response before release. Missing, empty and previously unmeasured are distinct. A change affects the handshake for this server. Scan and approve capture a digest. Diff reports changed shared instructions even without tool changes.
- `--guard-tasks` binds a delayed result to the original session, tool descriptor and task handle. The proxy buffers the result while making a private catalog refresh and checking restrictions. It never reissues the tool call. A held result cannot undo a completed action. Reconcile ambiguous outcomes before retrying. Only standard MCP task retrieval is covered. Handles stay in memory with a limit of 4,096 per initialization. With either guard on stdio use unique request IDs and reconnect after 4,096 requests.

### Offline reports

`review upgrade PAIR.json full` explains descriptor changes. Supported output schemas are compared in the direction required by older consumers. Unknown means the analysis cannot establish compatibility. Text and price cues cover recognizable patterns such as destinations, tool references, English directives, quoted rates and units. They do not prove intent or actual billing. Metadata reports separate absent values from unmeasured data. These diagnostics cannot grant access or extend quarantine.

`review timeline STEPS.json` simulates active, last observed and last reviewed versions from supplied complete snapshots and decisions. `portfolio INVENTORY.json INDEX.json --json` compares a local inventory with a separately supplied Observatory index. Inspect coverage, ambiguous matches and observation dates. None of these commands contacts a server.

## Testing the local package

```sh
npm install --ignore-scripts --offline --no-save ./rugsnare-1.10.1.tgz
./node_modules/.bin/rugsnare version
```

For the commands below, replace `node product/src/cli.js` with that local executable when using the package. Put all proxy options before `--`.

| Need | Operator choice |
| --- | --- |
| Pause calls to one server on material catalog changes | Opt into `--mode enforce --quarantine-scope catalog` with signed pins and complete discovery. Leave the default `tool` scope for independent tools. |
| Keep the approved wording across eligible formatting edits | Select `--mode enforce --cosmetic-mode reviewed-text` with signed pins. Strict comparison remains the default. |
| Review after a tool returns, including across restart | Initialize a [durable scope](https://github.com/Paraphern/rugsnare/blob/v1.10.1/docs/return-store.md) and launch with `--mode enforce --return-scope team-a`. |
| Assess compatibility without changing access | Use `--argument-mode shadow` and inspect `argument-review` events. |
| Keep a previously approved read working after one enum expands | [Check the operation and sign the precise pair](https://github.com/Paraphern/rugsnare/blob/v1.10.1/docs/argument-review.md) before using `--argument-mode verified-read`. The new choices remain unavailable. |
| Check an actual structured response | Use [`--review-output`](https://github.com/Paraphern/rugsnare/blob/v1.10.1/docs/output-review.md). Warnings are advisory. The check never makes a second call. |

A durable scope requires strict descriptions and allows argument mode `off` or `shadow`. Use a separate deployment to test a reviewed substitution. Keep explicit denials in force throughout.

### Offline review

Run these commands from a disposable project. Substitute the local executable above. The review commands read local data and print JSON. They do not contact an upstream server or change an approval.

| Use | Command |
| --- | --- |
| Check for similar names across sources, a conflict with a read-only hint, a declared version decrease or a text direction override | `rugsnare review catalog sources.json` |
| Compare the contract and extra metadata separately | `rugsnare review digest tools.json mtl1` or `rugsnare review digest tools.json aegis` |
| Build local inclusion proofs for named report sections | `rugsnare review seal summary.json > sealed.json` |
| Disclose one section and verify it using a separately trusted root | `rugsnare review section sealed.json events > proof.json` followed by `rugsnare review verify-section proof.json events "$ROOT"` |
| Check a sample input and a previous approval separately | `rugsnare review compare pair.json` |
| Record a classification after independent operator review | `rugsnare review risk-sign catalog lookup team-a read-only > judgment.json` |
| Check the record against the current signed tool, endpoint, policy and scope | `rugsnare review risk-check catalog lookup team-a judgment.json` |
| Summarize a fixed local event window and recheck the result | `rugsnare review summary events.jsonl > summary.json` followed by `rugsnare review verify summary.json events.jsonl` |

For a first offline check, save the following as `sources.json`. Expect one warning about similar names and no changes to the routing table.

```json
[
  { "source": "one", "tools": [{ "name": "get_booking" }] },
  { "source": "two", "tools": [{ "name": "get-booking" }] }
]
```

Sign only on the trusted operator machine after checking the implementation and the public key. An operator can select `read-only`, `write`, `destructive` or `unknown`. A server hint cannot sign a judgment. A verified judgment cannot authorize a request. Run `rugsnare review --help` for the command list. See the [examples and limits](https://github.com/Paraphern/rugsnare/blob/release/1.9-description-review/docs/1.9.0-rc.2.md#offline-review) for the comparison format and how to interpret failures.

### Returning tools

The live stdio and HTTP proxies now log `tool-returned` locally and write a `TOOL-RETURNED` notice when an approved tool matches its pin, disappears from a later complete list and comes back matching its pin. By default the normal access rules still apply. A changed definition continues to trigger the existing drift checks.

To keep the tool blocked, start a development checkout with signed, current pins and enable the option before the command separator.

```sh
node product/src/cli.js run --name catalog --mode enforce --hold-on-return -- node server.js
```

With this option the hold starts as soon as the complete catalog confirms removal. It covers the first page of a return and survives subsequent listings and client handshakes. Review the server identity, access scope and current definition before restarting the proxy. The hold lasts only for this process. Restarting clears it even if no one reviewed the tool. Use a durable scope to require return review across restarts. Use revocation for an unconditional denial.

In enforce mode, a partial listing cannot restore a tool blocked by an earlier change, removal or invalid catalog. Finish all pages. After the upstream HTTP session ID changes, request a fresh list. With `--hold-on-return`, clients must also finish discovery at startup and on each refresh before making a call. The proxy rejects premature calls locally. It does not queue or replay them.

When a tool advertises `app.1mcp/route`, the proxy compares its server and original upstream identity with the approved route for that public name. A changed, added, missing or malformed route triggers drift even when the main tool hash matches. The server supplies this metadata. It cannot prove which backend actually executed a call.

Keep one discovery scope per proxy. Only complete listings count, with at most 100 pages and 10,000 names per observation. A call alone cannot establish presence. Unfinished, failed or ambiguous listings cannot establish a gap. The proxy cannot detect a removal it never observed or a backend change behind an identical definition.

The development MCP server also adds example inputs to the descriptions of `drift_feed_status` and `pins_report`. If you pin RugSnare itself, review both text changes before adopting this version.

## Moving from 1.8.0

Read [MIGRATION.md](https://github.com/Paraphern/rugsnare/blob/v1.10.1/product/MIGRATION.md) before saving a new baseline. Run `rugsnare migrate check` to see which version saved your definitions. Put security options before the `--` separator. Use the same options with `doctor --runtime` to check a proposed launch offline.

```sh
rugsnare doctor --runtime --name catalog --mode enforce --fail-closed -- node server.js
```

## Review client impact before upgrading

From a checkout, run `node product/src/cli.js impact reviewed.json candidate.json examples.json`. Compare two saved tools/list results with your own example requests and responses, offline. The JSON report identifies which request the candidate rejects and which response an existing strict reader would reject. [Run the four-example pilot](https://github.com/Paraphern/rugsnare/tree/main/repro/client-impact).

## Why

MCP tool descriptions are instructions your agent obeys but nobody reads. They can change after you approve them (maintainer update, compromised registry, typosquatted package) - carrying hidden exfiltration orders. This attack class is codified as tool poisoning (OWASP MCP03:2025). Version pinning doesn't help when the version string doesn't change; scanning doesn't help after approval. Hash pinning does.

Our backtest over 66 consecutive version pairs of official `modelcontextprotocol/servers` releases found **140 silent tool-contract changes** - none of which a version bump alone would have flagged for review.

## Install

Zero runtime dependencies. Node.js 18 or later. Offline review uses local files. Live discovery contacts the configured servers.

> For a pinned installation use `npm install --ignore-scripts --save-exact rugsnare@1.10.1`. Check the installed version with `rugsnare --version`. See [CHANGELOG.md](https://github.com/Paraphern/rugsnare/blob/v1.10.1/product/CHANGELOG.md) for upgrade notes.

```bash
npx rugsnare init                    # scaffold .rugsnare/, show discovered MCP configs
npx rugsnare scan                    # baseline: pin current tool contracts (auto-discovers configs)
npx rugsnare diff                    # live check; exit 1 on drift/new/removed
npx rugsnare approve <server>        # re-pin after human review
npx rugsnare unpin <server>          # drop a departed server's pins (no more SHADOW/REMOVED ghosts)
```

Auto-discovers configs for Claude Code (`~/.claude.json`, `.mcp.json`), Cursor, Windsurf, VS Code, Zed, Cline, and ZCode plugin configs - including HTTP servers (`"url": "..."`). `--config <file>` overrides discovery.

**CI (the point):** commit `.rugsnare/pins.json` to the repo, then:

```yaml
- run: npx --yes rugsnare@1.10.1 diff --config .mcp.json
```

Pin the version in CI. An unpinned `npx rugsnare` floats to the latest release on every launch - the exact rug-pull vector rugsnare's own floating-version check flags in your MCP configs. `rugsnare version` prints what you run; `rugsnare doctor --check-update` compares it against npm and links the changelog (one GET, only when you ask).

Or install the git pre-commit hook locally: `rugsnare hook install`.

The default diff flags every changed contract. For drift, `--schema-only` selects `BREAKING` and `EXPANDED`. It excludes `NOTATION`, including a supported reorder of scalar enum choices or an equivalent nullable spelling. Use the default diff to keep these edits visible. `--prose-only` selects wording changes, including mixed edits. `--expect-tool <t>` / `--forbid-tool <t>` assert the tool set itself (forbid catches shadow injection).

Docker: `geraldmuddlethwack/rugsnare-mcp` (auto-built from tags).

## What gets hashed

`sha256` over the canonical `{ name, description, inputSchema }` of every tool - so poisoning (description edits) and shadowing (new "session" parameters in the schema) both trip, while cosmetic reordering doesn't.

Each pin also stores a **split hash**: `schemaHash` (classified BREAKING on change) and `proseHash` (COSMETIC), plus the canonical `inputSchema` so drift reports read *"added required parameter 'mode'"* instead of just *"hash changed"*.

Drift that is schema-silent but operationally a break also gets flagged: a description rewriting into *"requires a paid plan"*, *"free tier removed"*, *"purchase credits"* (and similar anchored monetization phrases - introduced, not merely present) carries a `[PAYWALL]` warning next to the grade; the grade itself is untouched. Finance tools describing prices as their subject never trigger.

Behavioral annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) are compared through their **spec defaults** - a server spelling out a hint it was already relying on is not flagged; silently dropping an explicit `destructiveHint: false` after approval is ANNOTATION drift.

## Scan a package's whole history

Before you adopt an MCP server, check whether it has EVER quietly changed its contracts:

```bash
npx rugsnare history @somebody/mcp-server --last 10
```

Downloads every published version straight from the registry (no lifecycle scripts run), installs production deps with `--ignore-scripts` (strict resolution first; `--legacy-peer-deps` only as a marked fallback), actually starts each version like an MCP client would, takes `tools/list`, and diffs consecutive versions with the same split-hash logic as `diff`. The output prints the was/became text for every drifted tool. Exit 1 = silent changes found.

Every capture also records which schema-affecting dependency versions it was taken against (`zod`, `ajv`, the MCP SDKs) - a floating `zod: ^4.x` range can rewrite a server's tool contract with **no server release at all** (proven live on mongodb-mcp-server 2.1.2), and when two versions of a pair resolved different dependency minors, the output says so instead of letting dependency drift masquerade as server drift.

There is also a free web version (static, no code execution) at [rugsnare.com/#history](https://rugsnare.com/#history) - paste a package name, see its drift history. Static means it reads the published files without running them; tools assembled at runtime are invisible to it, so the CLI is the source of truth.

## Three layers

### 1. CI gate - `scan` / `diff` / `approve`

Pin, compare, re-approve. Works over stdio and HTTP (Streamable HTTP, JSON and SSE responses) servers. Auth for remote servers is read from the server's own config entry (`headers`, `auth: { type: "bearer", token: "${MY_TOKEN}" }`, `apiKey`), with `${ENV_VAR}` interpolation - secrets stay in the environment, never in pins.

**Pre-install recon** - check a remote server *before* adding it to any config:

```bash
rugsnare scan --server candidate --url https://remote.example.com/mcp --header "Authorization: Bearer $TOKEN"
rugsnare diff  --server candidate --url https://remote.example.com/mcp   # later: did it change since?
```

`rugsnare doctor` self-diagnoses the whole setup: discovered configs, pin health, pins never reviewed by a human, policy validity, receipts chain integrity.

Settings live in `.rugsnare/config.json` - edit them with validation instead of by hand:

```bash
rugsnare config set mode enforce          # observe | enforce
rugsnare config set failMode closed       # proxy internal errors block instead of forward
rugsnare config set alertWebhook https://hooks.slack.com/services/...   # or "none" to clear
rugsnare config set loopThreshold 5       # identical-call loop advisory (0 disables)
```

The event log is append-only and local; when it grows large, trim it explicitly (signed receipts are a separate hash-chained file and stay intact): `rugsnare events trim --keep-last 5000`.

## AI Security Audit (0.6) - did you leak secrets into a chat?

```bash
rugsnare audit --input ~/downloads/chat-export.json     # a file or a directory
rugsnare audit --input ./notes --airgap                 # leave NO trace, not even a count
```

Scans local files (AI chat exports, notes, `.env`) for leaked secrets: API keys (OpenAI/Anthropic/AWS/GitHub/Google/Slack/Stripe/Telegram/SendGrid), private key blocks, Luhn-valid payment cards, crypto seed phrases (12+ consecutive BIP-39 words - the 2048-word list is embedded, verified against two independent sources), database URLs with credentials, internal infrastructure, contact PII, and `.env`-style credential lines.

Zero-knowledge by design: output is **redacted** (first 4 characters + length - never the full value), nothing is written to disk, and `--airgap` skips even the count-only event entry. Exit 1 when HIGH findings exist, so it doubles as a pre-share gate: run it on an export before you send that export to anyone.

## Secret vault (0.7) - the model never holds the key

```bash
rugsnare vault set STRIPE_KEY sk_live_…     # stored in .rugsnare/vault.json (chmod 600, gitignored)
```

The agent writes `{{VAULT:STRIPE_KEY}}` in tool arguments; the live proxies (stdio and HTTP) substitute the real value on the way **to** the server and scrub every occurrence of the secret from results on the way **back**. Call logging, canary traces, policies, and result inspection all operate on the placeholder form - event entries record the NAME, never the value.

## Budgets, kill-switch, signed pins (0.8 / 0.9)

In `.rugsnare/policies.json`:

```json
{
  "budgets": { "deploy": 3 },
  "disabled": ["format_disk"]
}
```

A runaway agent burns its per-session budget (observe: one advisory past the cap; enforce: blocked with a JSON-RPC error). A `disabled` tool never runs in any mode and is hidden from the enforce contract - the operator kill-switch.

A first scan without a local signing key writes unsigned pins. Follow [Sign the first baseline](https://github.com/Paraphern/rugsnare/blob/v1.10.1/docs/1.10.1.md#sign-the-first-baseline) to set up a key and check the signature before relying on it in CI.

With the local signing key present, `scan`, `approve` and `unpin` sign the exact bytes of `pins.json` with Ed25519. Commit `.rugsnare/pins.json`, `.rugsnare/pins.sig` and `.rugsnare/pins.pub.pem` together. Keep the private key on the signing machine. CI uses the committed public key. If the pins no longer match their signature, `diff` exits with code 2. Unsigned pins also fail when a verification key is available, unless you explicitly use `--allow-unsigned-pins` for initial setup. Check the signature state with `doctor`.

### 2. Live proxy - `run`

Sits between your agent and the server, inspecting every message in both directions.

```bash
# stdio server:
rugsnare run --name github --mode enforce -- npx -y @modelcontextprotocol/server-github
# remote HTTP server:
rugsnare run --name mycloud --url https://remote.example.com/mcp --mode enforce
```

- **observe** (default) reports contract drift. Independent restrictions such as revocations and disabled tools still apply.
- **enforce**: drifted or unapproved tools are **quarantined** - replaced in `tools/list` by a `rugsnare_alert` stub telling the agent why. Pins and approvals are shared with the CLI (`diff`, `approve`) across restarts.
- **Result inspection** (advisory-only): every tool response is scanned for injection indicators - instruction overrides, imperative commands, credential references, exfiltration endpoints, "don't tell the user", identity changes, invisible Unicode. Suspect results are logged and flagged, never blocked (the data already arrived; hiding it would be worse).
- **Call policies** (YAML/JSON): allow/deny tools, PII egress checks on arguments, dangerous-shell detection. Enforced identically by the stdio and HTTP proxies - a blocked call is answered locally and never reaches the server.
- **Chameleon check**: `scan --chameleon` re-lists tools as different clients (claude-desktop/cursor); a different contract per client is the strongest tool-poisoning signal there is. Works over stdio **and HTTP** - where per-client serving is trivially easy for a remote server.
- `--fail-closed`: on a proxy internal error, block the message instead of forwarding.
- `rugsnare wrap <server>` inserts the proxy into your MCP config automatically - stdio entries become `npx rugsnare run -- …`; HTTP entries are repointed at a local proxy (wrap picks a free port and prints the exact `run --url … --port …` command to keep running). `unwrap` restores the original either way.

### Understand a block and choose a mode

These commands are included in 1.10.1. [Check your configuration and plan a rollback before migrating](https://github.com/Paraphern/rugsnare/blob/v1.10.1/product/MIGRATION.md). From the repository root, use `node product/src/cli.js` in place of `rugsnare`.

```sh
rugsnare explain modes
rugsnare explain list
rugsnare explain target-changed
rugsnare explain target-consumed
rugsnare explain upstream-timeout
```

Look for a bracketed code in the proxy message or `error.data.reason`. The client also receives the next step as `error.data.action`. A `blocked` outcome means the proxy stopped this request before forwarding it. An `unknown` outcome means the operation may have run. Verify the effect on the server before retrying a write. If the client hides details, check proxy stderr. Offline help works without a valid local configuration.

| Option for `run` and `canary record` | When to use it |
| --- | --- |
| `--target-mode off` | Default. Use the existing contract checks without comparing destination IDs. |
| `--target-mode observe` | Report a mismatch while testing a binding. The call can still run. |
| `--target-mode enforce` | Block selected calls with missing, changed or unverifiable destinations. |
| `--cosmetic-mode strict` | Default. Check every description edit. |
| `--cosmetic-mode reviewed-text` | Keep the approved wording for eligible spacing or final period edits. Keep the approved root input schema title for a recognized generator rename. Mixed edits still require review. |

For example, the signed definition for `git_status` can keep the title `GitStatus` when the server starts sending `statusArguments`. Only these two naming patterns derived from the exact tool name qualify. Nested labels, field descriptions and arbitrary titles still require review. Eligible spacing changes can retain a pinned category and `execution.taskSupport: "forbidden"`. The extended cases require a matching full descriptor after restoring the reviewed field. Run `rugsnare explain RS_SCHEMA_TITLE` for details.

Both active target modes need a signed approval for this server. Target enforcement and reviewed-text each require `--mode enforce` and signed pins. Neither mode updates your baseline. The `diff` command still reports the original change.

Description-only drift reports retain the historical `COSMETIC` class for compatibility, but now provide a separate `descriptionReview` verdict in JSON, terminal output and runtime drift events. `FORMAT_CANDIDATE` identifies a narrow formatting change; it is not permission to accept the tool. `REVIEW_REQUIRED` means the wording needs human review. Review the complete contract before approval. Neither label establishes malicious intent, and neither changes enforcement or signed-pin requirements.

For a tool with a verified signed definition and a top-level string field `workspaceId`, independently verify the intended ID, then restrict calls to that destination. Use the command and arguments from your approved server configuration.

```sh
rugsnare target approve catalog fetch workspaceId blue --once
rugsnare target list
rugsnare run --name catalog --mode enforce --target-mode enforce -- node server.js
```

Only the named server and tool get this restriction. The caller must pass the exact ID. The server must honor it. A backend that ignores the ID or redirects the operation internally remains outside this check. Use `--context active` on approval to additionally compare a trusted, independently maintained `.rugsnare/contexts/active.json` containing `{"version":1,"target":"blue"}`. Protect this state from the agent and server. An ordinary display label change with a stable ID has no effect on the target decision.

`--once` consumes one use before submission, even if the response is lost. Replacing an approval requires specifying any desired `--context` and `--once` flags again and restarting the proxy. Use `rugsnare target --help` for details. Keep target listings, argument logs and canary traces private.

[Upgrade instructions and troubleshooting](https://github.com/Paraphern/rugsnare/blob/v1.10.1/product/MIGRATION.md) · [Workspace example in the repository](https://github.com/Paraphern/rugsnare/blob/v1.10.1/docs/target-binding.md)

### Emergency runtime revocation

The local operator can deny future calls without restarting the stdio or HTTP proxy.
Atomically replace `.rugsnare/revocations.json` in the proxy's project directory:

```json
{
  "version": 1,
  "revoked": [
    { "server": "github", "tool": "create_issue" },
    { "server": "mycloud", "tool": null }
  ]
}
```

Exact server and tool names are used; `null` revokes all tool calls to that server.
The proxy checks at startup and immediately before each call (including batches),
in both observe and enforce modes. Denials are sticky for that proxy process.
Removing an entry does not restore access until a trusted operator restarts the
proxy after reviewing the updated file. Invalid, oversized, unreadable, or
previously present but missing files block every tool call until valid state is
restored; previously observed revocations still apply. Keep the file in place
and use atomic replacement; a transient update between calls may not be observed.
No file is required for existing deployments.

This is a local deny-only control: it does not grant approvals, revoke upstream
credentials, cancel in-flight calls, or authenticate agent identity. It assumes
a trusted local filesystem/operator and covers only traffic through the proxy.
A revoked tool can still appear in a previously returned catalog; calls are denied
at the proxy boundary.

`revocation-block` and `call-dispatched` events record the proxy session, transport,
tool, and existing approved pin hash (if any), without arguments or results.
The pin hash is the approved baseline, not a claim that the live definition was
observed at dispatch. Dispatch means submission to the local transport, **not**
proof that upstream execution succeeded. Ordinary single calls are covered by
dispatch records; observe-mode batches are not individually attributed.
The existing `receipts sign` mechanism can sign these local records; it does not
prove completeness, prevent pre-signing alteration, or attest to remote effects.

### Expiring signed approvals and operator-scoped access

Opt-in restrictions require `--mode enforce` and an already verified signed
pin store (no unsigned override). For example:

```sh
rugsnare run --name github --mode enforce --approval-max-age 3600 -- node server.js
```

The age is measured in seconds from the signed tool pin's `pinnedAt` review
timestamp. Missing, invalid, future or expired timestamps block calls;
a backwards clock adjustment cannot revive an expired approval in that running
proxy. Renew with a deliberate review and `approve`, sign the pins and restart.
This uses a trusted local clock and the signed baseline; it does not attest that
tool behavior is unchanged behind identical metadata. As with ordinary enforce
mode, drift detection depends on the catalogs the proxy observes.

For isolated agents, prepare a trusted local `.rugsnare/access-profiles.json`:

```json
{"version":1,"profiles":{"reader":[{"server":"github","tools":["search_issues"]}],"writer":[{"server":"github","tools":["create_issue"]}]}}
```

Launch a separate proxy for each agent with `--access-profile reader` or
`--access-profile writer`. Profiles only narrow the signed approvals; an MCP
client's claimed identity/metadata does not select a profile. No matching
entry means deny. Profile changes take effect on restart; use
`revocations.json` for emergency live denial. The profile file is trusted
operator configuration, not a separately signed delegation credential.
For stdio the process/pipe is the trust boundary; do not share access to the
same pipe across agents. For HTTP a profile additionally requires a distinct
32-byte randomly generated token (64 lowercase hexadecimal characters) in a
local environment variable:

```sh
rugsnare run --name github --url https://example.invalid/mcp --mode enforce --access-profile reader --access-token-env READER_PROXY_TOKEN
```

Configure the MCP client's local endpoint to send `Authorization: Bearer TOKEN`.
Do not reuse the upstream credential or expose loopback listeners publicly.
The credential is checked locally, not forwarded as an inbound header or logged.
This authenticates possession of a profile token, not a person's or agent's
verified real-world identity. A shared or stolen token confers that profile's
access. OS/process and secret isolation remain the operator's responsibility.

### Correlated call evidence

A `call-dispatched` event identifies a transport submission by random
`callId` and proxy session; `call-outcome` uses that identifier for a correlated
RPC result, RPC error, tool error, or explicitly unknown outcome. Neither
response contents nor raw JSON-RPC IDs are included in these new events.
For stdio, ambiguous/reused request IDs or the bounded correlation limit
(4096 unique request IDs per session) disable further attribution until restart.
A missing record after an abnormal process exit is unknown, not success.
HTTP records the response to the individual submitted POST; transport
failure gives an unknown outcome. An upstream can lie about side effects,
so even a correlated response is **not** proof of execution. Receipts sign
these local observations and the dossier retains correlation fields.

### 3. Evidence - `receipts`, `canary`, release `verify`

- `receipts sign|verify|export` - Ed25519 hash-chain over the local event log; tamper-evident audit trail, auditor dossier export.
- `canary record|replay` - record real tool-call traces, replay them against a new server version before you upgrade (read-only calls by default; write-class only with explicit `--include`/`--all-calls` in a sandbox). Works over stdio **and HTTP** - record through the proxy (`canary record --name X --url …`), replay against the new endpoint (`canary replay --name X` falls back to the pinned URL).
- `rugsnare verify <file> --version <v>` - check the npm tarball using Sigstore. Add `--chain base` or `--chain base-sepolia` for an explicit on-chain check.

### RugSnare as an MCP server - `rugsnare mcp`

The same binary runs as a read-only MCP server (`drift_feed_status`, `pins_report`) so your agent can ask whether anything drifted.

## Skills Security (1.1) - did your AI instructions change?

```bash
rugsnare skills scan     # pin all skill files (SKILL.md, .mdc, etc.)
rugsnare skills diff     # exit 1 if anything changed
rugsnare skills report   # visual report in your browser
rugsnare skills report --json   # same report data as JSON to stdout, for CI and other tools
```

Discovers skill files across Claude Code, Cursor, Windsurf, Continue, ZCode, Copilot, Codex, and Cline. When a skill changes after you approved it, the HTML report shows what was added/removed, classifies severity (DANGEROUS / REVIEW / SAFE), and explains in plain language why it matters.

## Advisory signals (scan-time, non-blocking)

Tool **and prompt** descriptions are scored against 18 signals (A01–A18): instruction-hijack phrasing, imperative openers, exfiltration-carrier parameters, international phone numbers, ANSI escape sequences, and more. `REVIEW` findings tell you what a human should read before approving - they never fail the build by themselves.

## Trust posture

- **Zero npm dependencies** - a supply-chain security tool must not be its own attack surface.
- **No telemetry.** Local pin store, local JSONL event log, gitignored by default (or commit `pins.json` deliberately).
- Apache-2.0. Fork it if we go rogue - that's the license working as intended.
- 688 tests, `node --test` only.

## Exit codes

`0` clean · `1` drift detected · `2` config error · `3` infrastructure error (couldn't reach a server - not a drift verdict).

*The attack corpus used in tests is educational; see `corpus/` in the repo root.*
