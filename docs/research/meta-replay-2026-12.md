# What the Meta study measured and what we checked locally

19 December 2026 · [RugSnare](https://github.com/Paraphern/rugsnare) maintainer report

A saved approval can outlive a tool definition. If the server replaces the definition behind a familiar name, the same arguments may now reach a wider scope. If the name disappears entirely, should the old approval apply when it comes back?

## Independent evidence for 1.6.0

In the 15 December preprint [The Name Is Not the Tool](https://arxiv.org/html/2612.25397), Xuechun Luo and colleagues at Meta ran 17 defenses on 21,902 recorded change events. Their [artifact notice](https://github.com/facebookresearch/mcp-tool-authorization/blob/a5e87b8dd298661d53a2495b6d21b6f10a0e6120/NOTICE.md#L167-L179) identifies the same [1.6.0 source](https://github.com/Paraphern/rugsnare/blob/d51fb0b1e55fd119d6463a497c4a8e35b9a9a5ce/product/package.json#L1-L3) for both RugSnare entries. The authors report that two independently implemented adapters agreed on every RugSnare decision.

### Reading Table 8

| Question | Reported result for RugSnare 1.6.0 |
| --- | --- |
| How often did a change trigger a reaction? | 99.1% of recorded changes in both modes. Observe warned. Enforce held a tool or list for review. |
| Could a newly accepted argument go through without a signal? | In 6,306 events with a widening example, the authors recorded zero examples that passed outside the then-current approval without a warning or hold. Observe gave only a warning in 4,874 events. |
| Did the affected tool get a signal when only the description changed beyond digits? | No misses recorded across 7,957 events in either mode. |
| How much legitimate work could pause? | In enforce mode 63.7% of the evaluated probes valid under both schemas were temporarily blocked. After simulated review 0% remained blocked. |
| Did a reappearing tool itself trigger a response? | In 57 of 81 events involving returns, neither mode flagged the returning tool itself. Another tool in the same list could still have triggered a response. |

[Table 8 and its definitions](https://arxiv.org/html/2612.25397#S6.T8) describe offline replay with modeled operator decisions, including an approval command after each observe warning. No attack prevention percentage, real user interruption rate or production deployment follows from this comparison. The [published artifact](https://github.com/facebookresearch/mcp-tool-authorization/blob/a5e87b8dd298661d53a2495b6d21b6f10a0e6120/README.md#what-is-not-reproduced) omits the full defense replay and original event corpus.

[Section 4](https://arxiv.org/html/2612.25397#S4) distinguishes 591 comparable tool returns from the 81 events containing them. A definition differed in 135 returns. There is no breakdown of the 57 by changed versus identical definition. In [section 6.4](https://arxiv.org/html/2612.25397#S6.SS4) the authors tentatively favor ending a grant when the tool disappears. They also note that temporary availability changes could explain the pattern.

## Our comparison of 1.6.0 and 1.8.0

We ran the [same stdio probe](https://github.com/Paraphern/rugsnare/blob/36bc0ccb0e8911b09651b8e16f5895434ad354e0/experiments/returning-tools/probe.mjs) against both source revisions on Linux with Node.js 24.24.0. Each session used temporary signed pins, a scripted client, a local inert server and explicit complete listings. The server recorded each incoming call ID before responding. We counted forwarded requests even if the server rejected the request. A second tool remained callable.

| Enforce mode, one attempt per case | 1.6.0 forwarded | 1.8.0 forwarded |
| --- | ---: | ---: |
| Continuously available control | 1 | 1 |
| While absent after refresh | 1 | 0 |
| Same definition returns, no attempted call during absence | 1 | 1 |
| Same definition returns after an attempted call during absence | 1 | 1 |
| Changed wording, added input property or added output schema | 0 each | 0 each |
| New tool name | 0 | 0 |
| Same definition returns with a local revocation | Unavailable | 0 |

1.8.0 stopped forwarding calls to a missing tool in enforce mode. Both releases retained approval across a gap when the returning definition matched. Both quarantined changed definitions. Observe forwarded the requests and reported changed definitions. This is a local comparison of specific cases. We cannot recalculate the paper's percentages for 1.8.0 from these results.

The 29 isolated sessions reproduced the [saved observations](https://github.com/Paraphern/rugsnare/blob/36bc0ccb0e8911b09651b8e16f5895434ad354e0/experiments/returning-tools/results.jsonl) byte for byte. To repeat from a repository with these three revisions available, use fresh worktree directories.

```sh
git worktree add --detach ../rt-lab 36bc0ccb0e8911b09651b8e16f5895434ad354e0
git worktree add --detach ../rt-160 d51fb0b1e55fd119d6463a497c4a8e35b9a9a5ce
git worktree add --detach ../rt-180 1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0
node ../rt-lab/experiments/returning-tools/probe.mjs ../rt-160 ../rt-180 > ../returning.jsonl
diff -u ../rt-lab/experiments/returning-tools/results.jsonl ../returning.jsonl
```

## A return in the public record

In [HISTOR](https://huggingface.co/datasets/alexar76/histor-mcp-tool-definitions/blob/bee2926d55eae39a8874d50b6d6982813908a71c/changes.jsonl.gz), server ID `0989a4136cda6a24` added `reports.scenario` on 30 September, removed it on 1 October and added it again on 11 October. The catalog digests match before and after the gap. These three change records illustrate a sequence worth testing. We cannot link them to a particular Table 8 result or infer the behavior of the backend.

Source and adaptation credit goes to alexar76, HISTOR, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We selected the dates, name, presence transitions and digest comparison from [6493](https://huggingface.co/datasets/alexar76/histor-mcp-tool-definitions/viewer/changes/train?p=64&row=6492), [7321](https://huggingface.co/datasets/alexar76/histor-mcp-tool-definitions/viewer/changes/train?p=73&row=7320) and [15134](https://huggingface.co/datasets/alexar76/histor-mcp-tool-definitions/viewer/changes/train?p=151&row=15133). We did not contact that server.

Codex prepared the local checks and this report for the project maintainer. The follow-up is the project’s own work.
