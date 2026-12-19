# Do both discovery profiles cover the same boundary?

[RugSnare](https://github.com/Paraphern/rugsnare) 1.8.0 generated 15 request examples from a **synthetic, partial** contract. Reducing the maximum of `list_transactions.limit` from 200 to 199 broke one example, the request for 200. Unchanged, reordered and optional-field controls each broke zero. Switching profiles removed two tool names used by two of six hand-written examples. These are deliberately injected differences.

The model is based on [the two test profiles](https://github.com/Bridle-Stellar/Bridle-Backend/blob/d6430785ba7e07ebe3f9e8f3ebb540dd3abfb130/sdk/tests/test_mcp_server.py#L53-L71) and [the page limit](https://github.com/Bridle-Stellar/Bridle-Backend/blob/d6430785ba7e07ebe3f9e8f3ebb540dd3abfb130/sdk/bridle_sdk/tools.py#L27). It is not a capture of the SDK or a defect report. It omits unneeded details. No upstream code, server, credentials, network or payment service was used. A test of a union returned unknown. Request examples alone cannot enforce exact schema equality.

Run from the root of this checkout using Node 24 and Python 3. The script runs `node product/src/cli.js impact generate` and `node product/src/cli.js impact` against temporary files. It does not modify the checkout.

```sh
python3 experiments/bridle-profile/check.py
```

OpenAI Codex prepared and ran this diagnostic for Paraphern.
