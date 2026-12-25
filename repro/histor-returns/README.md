# Regression checks for tools that disappear and return

The [Meta preprint](https://arxiv.org/html/2612.25397#S4.SS4) counts 591 comparable tool returns in 81 change events. An event can contain several returning names. The [paper's comparison](https://arxiv.org/html/2612.25397#S6.T8) counts a miss when even one returning name lacked a signal. It evaluated [1.6.0](https://github.com/facebookresearch/mcp-tool-authorization/blob/a5e87b8dd298661d53a2495b6d21b6f10a0e6120/NOTICE.md#L167-L179). The later versions, fixtures and measurements below are project work.

## Run without network access

From the checkout root, run

```sh
node --test --test-name-pattern=HISTOR product/test/tool-return.test.js
```

The same checks run through the existing product test and prepack commands. They need no datasets or external services. The [fixture](../../product/test/fixtures/histor-returns.json) keeps the number of returns per event and the combination of fields that changed on each return. It replaces the original order, names, wording and schemas. Each group uses a separate temporary directory, a signed baseline and an independent continuously available control.

Each of the 81 groups runs on both in-memory stdio and HTTP transports, once in ordinary enforcement and once with a process hold. The test checks the actual names forwarded to each in-memory receiver. The sequence is a complete initial list, a complete list with only the control, then a two-page return. The first page must not emit a return notice. After the last page, every identical name must have exactly one notice and every changed name a drift alert. All three control calls must reach the receiver. The signed pins must still verify, with identical contents.

| Per transport and policy | Ordinary enforcement | With a return hold |
| --- | ---: | ---: |
| Identical definitions with notices | 456 | 456 |
| Changed definitions with alerts | 135 | 135 |
| Calls received for identical returns | 456 | 0 |
| Calls received for changed returns | 0 | 0 |
| Control calls received | 243 | 243 |

These synthetic names do not exercise policies keyed to a real tool name. In our separate local stdio comparison using the original names and definitions, 442 of the 456 identical returns reached the inert receiver under ordinary enforcement on 1.6.0, 1.8.0 and 1.9.0-rc.1. On a repeat with the RC, all 14 other calls required separate policy approval. None of the 135 changed calls reached the receiver. Only the RC emitted the new notice. A process hold stops all 591 calls in the RC. Use a [durable scope](../../docs/return-store.md) if the hold must survive restart. These runs used empty argument objects and measured receipt only.

## Regenerate from the frozen snapshot

Use the [20 October 2026 HISTOR snapshot](https://doi.org/10.5281/zenodo.23512760) by alexar76, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Keep its [manifest](https://histor.modelmarket.dev/datasets/2026-10-20/manifest.json), servers.jsonl.gz, changes.jsonl.gz and toolsets.jsonl.gz together outside this checkout. We adapted the dataset into anonymous event groups and aggregate counts. No original tool definitions are distributed here.

```sh
snapshot=/path/to/histor-2026-10-20
python3 -B repro/histor-returns/generate.py "$snapshot" --check product/test/fixtures/histor-returns.json
results=$(mktemp)
node --max-old-space-size=3000 repro/histor-returns/reviewed-text.mjs "$snapshot" . > "$results"
diff -u repro/histor-returns/reviewed-text.json "$results"
```

The generator checks the pinned manifest, file sizes, SHA-256 digests and row counts. It pairs a removal with the next addition by server and name, comparing the definition before removal to the one on return. Of 761 returns, 170 lacked a required catalog. Of the 81 remaining groups, 46 had only identical returns, 11 mixed identical and changed definitions, and 24 had only changes. This accounts for 57 groups with at least one identical return. We lack the authors' event IDs and decision records. Matching the count does not establish identical event membership.

## How much work could reviewed text save?

The [offline text comparison](reviewed-text.mjs) considers each adjacent pair independently. It pins the older definition and applies the existing presentation and comparison functions to the newer one. A qualifying edit must restore the reviewed descriptor and yield UNCHANGED. Five synthetic controls cover repeated spaces, a final period, changed words, changed numbers and an output change.

Among 21,902 complete changes, 10,313 included at least one pair with only a description edit. Strict comparison flagged all 41,087 such pairs. Just four qualified for reviewed wording, all final-period edits in one mixed event. None of the 14,190 digit-only pairs qualified. Of 6,317 events containing only description edits, none qualified in full. [Aggregate counts](reviewed-text.json). We also ran this check against [1.8.0](https://github.com/Paraphern/rugsnare/tree/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0). The counts matched in every field. To repeat on a second checkout, replace the final dot in the Node command with that checkout's root. Only the version string should differ.

Do not treat this option as a general solution to review workload. We did not measure prompts, human time or the paper's shared-input refusal rate. Do not ignore numbers by default. A numeric change can alter a limit. For existing return holds, [list only the names awaiting review](../../docs/return-store.md#find-held-tools-in-a-large-scope) without changing access.
