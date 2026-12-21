# Approved Spring tool catalog: offline compatibility

This experiment uses [RugSnare](https://github.com/Paraphern/rugsnare) 1.8.0 (`pinTool`, `compareTools`, `compareExamples`) to read the public approved contract linked to [Spring AI #7678](https://github.com/spring-projects/spring-ai/issues/7678). The original demonstration and fixture belong to mekkiamiri/mcp-tool-choice-test. The inputs below are synthetic controls on its read-only schedule tool. No Java library, model, server, or tool execution is involved. Prepared with Codex.

Obtain the original [mcp-contract.approved.json](https://github.com/mekkiamiri/mcp-tool-choice-test/blob/a29e94bc507dbaf6acc4ad9829dfa6db5198db9a/spring/src/test/resources/tool-choice/mcp-contract.approved.json) from that exact commit, save it locally as `approved.json`, and run from this branch's root (tested with Node 24.24.0):

```sh
node experiments/spring-approved-format/check.mjs approved.json
```

All three original tool descriptors can be pinned and compared with an identical copy without converting their format (3 unchanged). The synthetic input `{}` is accepted by the original schema for `match_schedule`.

| Control | Contract status | Example impact |
| --- | --- | --- |
| Identity | UNCHANGED | compatible |
| Tool key reordering | UNCHANGED | compatible |
| Plain description edit | DRIFT / COSMETIC | compatible |
| Previously optional team made required | DRIFT / BREAKING | breaking |
| New optional language field | DRIFT / EXPANDED | compatible |

The descriptor comparator sees the description edit. The COSMETIC label and compatible input example do not establish that a model will make the same tool choice. This fixture has no declared output schemas. The single prompt and the resource collections are outside this comparison. The check is therefore complementary to a tool-choice test, not a validation of it. No independent adoption, cross-library equivalence, or contribution to Spring AI is claimed.

Spring AI requires human review of AI-assisted contributions and prohibits submissions from accounts controlled by autonomous AI bots. This result is kept as an isolated experiment in our own repository without submitting a comment or PR upstream.
