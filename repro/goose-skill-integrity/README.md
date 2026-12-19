# Goose / SEP-2640 skill digest interoperability

A narrow offline regression test, not a Goose runtime integration or an approval implementation.

## Run

From the repository root with Node.js >=18:

```sh
node --test --test-name-pattern=SEP-2640 product/test/skills-pin.test.js
```

The test uses the existing RugSnare `hashSkillFile`, `pinAllSkills` and `diffSkills` functions. Its current-manifest comparator models only the URI, byte-size and SHA-256 checks in [Goose PR #13645, pinned source](https://github.com/vincenzopalazzo/edvige/blob/70c26659e709a07d5884806a511f4e00024a533e/crates/goose/src/skills/mcp.rs#L675-L690). Both versions have the same valid, unchanged frontmatter; the test does not execute Goose, YAML parsing, MCP transport or model calls.

| Scenario | Current-manifest comparator (expected) | RugSnare local pin diff (expected) |
| --- | --- | --- |
| A served with A's manifest | accept | UNCHANGED |
| B served with B's manifest, same URI and byte length | accept | DRIFT |
| B served with A's manifest | reject | DRIFT |
| Supporting file changes with refreshed digest | accept | DRIFT for supporting file |
| Another origin, same skill URI, unchanged bytes | accept | UNCHANGED for that origin |
| Original bytes restored | accept | UNCHANGED |

Negative controls include a different URI and malformed uppercase digest. The reviewed fixture baseline is serialized and reloaded on each diff; the diff must not advance it. The fixed origin aliases are synthetic local folders, not a general-purpose remote URI importer.

## Digest mapping

[SEP-2640](https://skills.extensions.modelcontextprotocol.io/specification/beta/skills) represents a file digest as `sha256:<64 lowercase hex characters>`. RugSnare's local skill pins store the lowercase hex digest alone. Both hash the raw file bytes; sizes must be byte counts, not JavaScript string lengths. A strict prefix/format check makes the conversion unambiguous. A matching digest does not imply matching approval or identity: a real adapter must bind the pin to the server origin, skill URI and resource URI, validate all listed files, and handle added/removed entries. This fixture uses text files, not arbitrary binary resources.

## Follow-up in Goose

The current PR explicitly defers approval and grading of changes since approval. The proposed host-level test for that later work is: approve A, restart with the same trusted local approval store, advertise B with its correct new manifest, and require a new approval before loading B. Test unchanged A and stale-manifest tampering separately. Do not equate this offline test with a passing two-session Goose integration test.

No changes to the distributed RugSnare package or release version are necessary for this pilot.
