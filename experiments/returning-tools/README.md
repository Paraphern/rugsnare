# Returning tools on the development branch

For the 1.9.0-rc.1 comparison, use [the release verifier](../../docs/1.9.0-rc.1.md#repeat-the-checks). The JSONL records below retain their original development version labels. The restart cases here exercise the process-only flag. [Durable scopes](../../docs/return-store.md) have separate restart, review and recovery checks.

This directory extends the [project-side comparison](../../docs/research/meta-replay-2026-12.md). The published 1.8.0 package has no `--hold-on-return` option. Both candidate runs below use unreleased source based on 1.8.0. The output marks it with `candidate: true`.

From the repository root, with the original revisions already fetched and Node.js 24 available, run

```sh
git worktree add --detach ../rt-160 d51fb0b1e55fd119d6463a497c4a8e35b9a9a5ce
git worktree add --detach ../rt-180 1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0
node experiments/returning-tools/probe.mjs ../rt-160 ../rt-180 > ../before.jsonl
diff -u experiments/returning-tools/results.jsonl ../before.jsonl
node experiments/returning-tools/probe.mjs --candidate . > ../after.jsonl
diff -u experiments/returning-tools/candidate.jsonl ../after.jsonl
cd product && npm test
```

The before run contains 29 isolated stdio sessions. The candidate runs the same 15 scenarios applicable to 1.8.0 and adds 8 enforce sessions with holds enabled. All use local inert tools, temporary keys, explicit listings and server-side request counts. Neither a real provider nor a deployed MCP server participated.

| Enforce case | Stable 1.8.0 | Candidate default | Candidate with holds |
| --- | --- | --- | --- |
| Continuously present | 1 forwarded | 1, no notice | 1, no notice |
| Missing at call time | 0 | 0 | 0 |
| Identical return after confirmed absence | 1 | 1, one notice | 0, one notice |
| Identical return without a call during absence | 1 | 1, one notice | 0, one notice |
| Changed wording, input or output | 0 each | 0 each, drift | 0 each, drift |
| New name or explicit revocation | 0 each | 0 each | 0 each |

The unaffected control remained callable. A matching return now produces a local notification in observe mode as well. Count the `notices` field separately from contract drift. Holding is a proxy-process restriction. It neither edits the signed pins nor proves that the operator completed a review before restarting.

The tests cover page boundaries, empty lists, malformed replies, RPC errors, duplicate names, stale pages with reused cursors, both response orders for overlapping stdio refreshes, session changes, server isolation and local HTTP requests over loopback. A separate test uses the sequence of presence changes for one name in HISTOR with synthetic tool definitions. See the [source and adaptation notes](../../docs/research/meta-replay-2026-12.md#a-return-in-the-public-record). No inference about the 57 events in the paper follows from this sample.

Codex implemented and tested this follow-up for the project maintainer.

## What happens while a decision is pending?

The product tests send the waiting client's request only after the proxy has processed the new list, revocation or simulated deadline. They count requests at the stdio and HTTP transport boundaries. Independent loopback HTTP tests also check session replacement and two simultaneous proxies with the same tool names.

| State when the request reaches the proxy in enforce mode | Calls forwarded to the affected tool |
| --- | ---: |
| Changed wording, changed advertised source, local revocation or expired approval | 0 each |
| Previously removed tool back under `--hold-on-return` | 0 |
| First matching page after a denial, with a failed second page | 0 |
| Matching definition or reordered keys after a complete refresh | 1 each |

The neighboring tool stayed callable after a complete refresh. The optional hold requires a complete listing before use and rejects calls during new discovery. With normal enforcement the previous matching tool can still be used on a partial page if its name remains declared and no denial intervened. Duplicate names, cursor cycles and pages explicitly marked incomplete cannot establish a disappearance or clear an earlier denial. The route check compares the server's advertised `app.1mcp/route` pair within the pinned public tool name. It cannot authenticate the backend.

Run the proxy tests and the independent host experiment from the repository root.

```sh
(cd product && node --test test/tool-return.test.js test/proxy-catalog.test.js test/proxy-http-integrity.test.js)
node --test experiments/returning-tools/pending.test.mjs
```

[The host experiment](pending.mjs) models a trusted caller with its own prompt. It snapshots validated JSON before waiting and resolves the original tool again after the decision. A new complete generation can keep the same definition. Changes to the caller's upstream, target, discovery scope, policy revision, full descriptor or arguments cancel the pending call. Authorization is checked synchronously again at handoff. The host supplies the state and a synchronous receiver. No client-supplied approval flag is trusted.

The experiment uses a programmatic promise and an in-memory receiver. The proxy does not see an external application's prompt. If an update never reaches the host, the missed-refresh control still forwards one call. The [SudoWall regression](https://github.com/ABDULMUNAFZ/sudowall/pull/24) is a separate gateway test. None of these trials involved a human decision.

## What persists after restarting the proxy?

Run the development checkout with Node.js 24.

```sh
node experiments/returning-tools/probe.mjs --restart . > ../restart.jsonl
diff -u experiments/returning-tools/restart.jsonl ../restart.jsonl
```

Each pair starts the real stdio proxy twice with `--mode enforce --hold-on-return` in the same temporary directory. The first process sees the tool disappear and return. After its clean exit, the second process lists the returned tool again. No approval or scan intervenes. Both processes use the same signed pin bytes and one shared fixture log with distinct request IDs.

| Requests received by the inert fixture | Before restart | After restart |
| --- | ---: | ---: |
| Identical definition | 0 | 1 |
| Identical definition with a local revocation file still in place | 0 | 0 |
| Changed description | 0 | 0 |

The neighboring tool remained callable in all three pairs. This records the limit of the current in-memory hold. A restart can restore access without an operator decision. The revocation file and the changed definition independently blocked the two controls. The probe does not exercise a crash, concurrent writers, HTTP or a durable return hold.

## Review the diagnostic descriptions independently

On Linux with Node.js 24.24.0, `npm test` in `product` passed 782/782 on this candidate. The same run passed 781/781 after restoring the four files from the parent of the separate diagnostic commit. That parent lacks the extra example test. To reproduce the second run, use a disposable worktree.

```sh
git worktree add --detach ../rt-core HEAD
git -C ../rt-core restore --source=32f59279969c4730907d832ec3da92f3b49eeca5 -- product/src/mcp-server.js product/worker/src/index.js smithery/server/mcp-server.js product/test/mcp-server.test.js
(cd ../rt-core/product && npm test)
```

The two local stdio catalogs and the locally invoked Worker agreed on each revision. Both descriptions changed with a `COSMETIC` grade. Both compact arrays measured 607 bytes. Review those pins independently before adopting any release. The diagnostic test used local data and a stub feed.

| Tool surface | Hash |
| --- | --- |
| Previous descriptions | `a7f60d0b5cc214dada5b2c1ec51ff080e0b0828694a0104733b2cc1d5967fb2e` |
| Candidate descriptions | `232b28aee7140d6905d6907bde64c44e42622686acc27255e14eb0487e355434` |

The previous 29 baseline and 23 candidate rows reproduced byte for byte. The independent [approval scope examples](https://github.com/Paraphern/rugsnare/tree/84630f98d780afc6c9362a16b0a32a0bc4e51711/repro/approval-scope) also reproduced the stored output on both transports. These are local regression checks, separate from the published research sample.
