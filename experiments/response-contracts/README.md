# Check captured tool responses

Pilot branch only. Run from the repository root with Node 24. This does not change proxy enforcement or run code from PRs.

    node product/src/cli.js check-results tools.json calls.json

Supply one complete tools/list result and a JSON array of decoded successful RPC envelopes stripped of the RPC wrapper, e.g.
`[{"id":"sample","tool":"count","result":{"content":[],"structuredContent":{"result":0}}}]`.
Use 1–500 calls, unique non-sensitive string IDs and a listing from the same server revision and negotiated protocol. Only IDs, tool names, verdicts and reasons are printed. Keep real captures local and sanitized.

Exit 0 means every sample matched. Exit 1 means a successful call lacked required structured content or failed the declared schema. Exit 2 means invalid input or unresolved evidence without a rejection (including tool errors, missing output schema and unlisted tools). Inspect individual rows for mixed runs. This checks structured data against a schema subset, not text, full protocol conformance or business semantics. Use well-formed schemas. Local references support simple #/$defs/name targets only, no remote fetches. Draft-07 references are unresolved. Evaluation is bounded at 64 nested levels and 10,000 visits per witness. An anyOf match suffices, otherwise an unresolved alternative prevents a definitive rejection from that keyword.

## Reproduce

    node --test product/test/gradation.test.js
    root="$PWD"
    work=$(mktemp -d)
    cp experiments/response-contracts/capture.mjs "$work/"
    cd "$work"
    npm install --ignore-scripts @prefecthq/fastmcp-ts@1.18.2 @modelcontextprotocol/client@2.4.0 @modelcontextprotocol/server@2.4.0 zod@4.6.7
    node capture.mjs
    node "$root/experiments/response-contracts/check.mjs"

[FastMCP #7361](https://github.com/PrefectHQ/fastmcp/issues/7361) was reported by wufei-png. The local HTTP fixture uses synthetic tools and negotiated 2025-11-25 in this run. It captures calls before discovery, then verifies post-discovery behavior separately. Listings must be equal. Expect six missing structured results and one accepted object before, seven accepted with an explicit ToolResult workaround, six mismatches for the wrong key. The workaround is local. This is a pinned reproduction, so the baseline assertions should change when testing an upstream fix.

[AWS #421](https://github.com/aws/context-ontology-accelerator/issues/421) uses a mirrored Pydantic success model and synthetic pages, without AWS calls. From the repository root in an isolated Python environment:

    python -m pip install pydantic==2.13.4 'jsonschema>=4,<5'
    tmp=$(mktemp -d)
    ln -s "$PWD/product/src/cli.js" "$tmp/rugsnare"
    PATH="$tmp:$PATH" python experiments/response-contracts/aws.py

Expected agreement with Draft202012Validator on 8/8 cases (5 accepted and 3 rejected). This tests the `current` field of `impact` with identical snapshots, not version drift.
