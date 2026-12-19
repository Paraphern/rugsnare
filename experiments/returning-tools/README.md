# Returning tools on the development branch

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
