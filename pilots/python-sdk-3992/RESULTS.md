# Schema equality and dispatch compatibility

14 December 2026 · [Tested revision](https://github.com/Paraphern/rugsnare/tree/1ee6bde52bc271dcf6958d55c02f7db60fcc0c64/pilots/python-sdk-3992)

RugSnare 1.7.2 schemaHash confirmed equal advertised inputs for two handlers with different call requirements. The Python probe checked dispatch separately. Adapted from the Person example in [Python SDK 3992](https://github.com/modelcontextprotocol/python-sdk/issues/3992). Nine synthetic in-process calls using mcp 2.3.0 and Pydantic 2.14.4, no live server.

| greet variant | Hash prefix | Flat name | Wrapped who | Empty |
|---|---|---|---|---|
| Flat signature | f5db7015191564a8 | pass | reject | reject |
| Person argument | a1c87d34cf28b4f4 | reject | pass | reject |
| Person with parameters overwritten | f5db7015191564a8 | reject | pass | reject |

The third row deliberately simulates an incomplete change. SDK list_tools reads info.parameters while validation uses fn_metadata. A flat request therefore still fails with a missing who field in this control.

    uv run --no-project --python 3.12 --with mcp==2.3.0 --with pydantic==2.14.4 python probe.py | node check.mjs

Run from this directory. For a candidate fix add a fourth registration via its public API. Compare the advertised schema to the intended contract and require a flat call with name Ada to return Ada:friend when title is omitted. Preserve the third row as a negative control.
