# Archived MCP input compatibility · 15 December 2026

RugSnare 1.7.2 with pilot changes from 2222fa4c. [Pairs](pairs.json) · [Results](results.json) · [Source inventories](../../audits/drift-watch/pins) · [Previous 20 pairs and separate local output checks](../compatibility-20/README.md)

From this directory with Node 24 and Python jsonschema 4.26.0 installed, run

```sh
node bench.mjs > samples.ndjson &&
python verify.py < samples.ndjson > reproduced.json &&
diff -u results.json reproduced.json
```

25 selected packages, 50 snapshots. The runner checks embedded version suffixes. Figma and Firebase filename pairs with identical embedded versions were excluded. Endpoints may be nonconsecutive. No archived server code ran.

All 4,425 synthetic examples passed their base input schemas. Coverage was 498 of 508 base tools. For 3,439 same-name examples, Python agreed with RugSnare on 2,837 accepts and 602 rejects. Currents empty strings account for 427 rejects. These counts depend on the generator and cannot estimate failure rates in production.

103 base tool names were absent across pairs, affecting 986 examples. Azure DevOps alone accounts for 75 names and 751 examples. Check discovery settings and permissions before inferring removal. The snapshots lack output schemas and cannot establish runtime behavior.
