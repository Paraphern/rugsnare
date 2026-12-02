# Shortcut story reads in Prometheus Agent OS

Offline pilot for [Prometheus #5](https://github.com/tylew/prometheus-agent-os/issues/5), requested by the maintainer. The two tool names come from the issue. Both catalogs deliberately expose one read tool with the same description and minimal input schema. The old public tool documents `storyPublicId`; the hosted replacement's exact input schema and response have not been independently captured. This experiment isolates the name change. The two stories, tool responses and calls are synthetic.

| Pinned CLI | Result on the rename |
|---|---|
| RugSnare 1.7.2 | diff exited 1 with NEW and REMOVED. impact migrations suggested get_story because the descriptions match. |
| @mcp-contracts/cli 0.10.0 | diff exited 1. Removal breaking, addition safe. The diff did not link them. |
| paulochastinet/mcp-diff 0.1.0 | diff exited 1. TOOL_RENAMED identified get_story as a possible replacement. |

The pilot executes the upstream Python Tracker.get → Mcp.get → Mcp._ask path. A deterministic adapter replaces events.claude_json, verifies its requested tool against its single-tool allow list and the explicit reviewer template entry, extracts the requested story number, and dispatches a local JSON-RPC call. Two distinct inputs guard against a constant reply. The original source read sc-42 / Ready and sc-43 / Done against the old catalog and failed both against the new one. An in-memory candidate changed the name in the tracker and the explicit reviewer allow entry. Both reads then matched the original ID and state. No changes were made to Prometheus.

As a separate post-migration check, we approved the new catalog and replayed one synthetic call with RugSnare. Keeping the full JSON text response identical produced SAFE. Changing only Ready to Closed kept the shape identical and produced DO NOT UPGRADE. This rule compares the exact fixture text and is sensitive to formatting. The other CLIs were compared in diff mode only.

The reviewer check covers the adapter's allow list and the explicit template entry. Full generated role settings, effective Claude permissions, real argument mapping and a hosted read remain unverified. A sanitized get_story definition plus one read-only example with expected ID/state would let us replace the assumed signature. Do not send tokens or private story content.

## Reproduce

From this directory, with Python 3 and a current Node/npm, run the following in a fresh working directory containing pilot.py. Installing and building the CLIs requires network access. The comparison uses local subprocesses only.

```sh
git clone https://github.com/tylew/prometheus-agent-os prometheus
git -C prometheus checkout 154a5e33380dc4d2b9b449723d33b4f86f1d54b8
git clone https://github.com/paulochastinet/mcp-diff paulo
git -C paulo checkout 74cd12287c49122440f5163ef44fcb15aca08b6b
(cd paulo && npm ci && npm run build)
chmod +x paulo/dist/cli.js
npm install --prefix cli --ignore-scripts rugsnare@1.7.2 @mcp-contracts/cli@0.10.0
python3 pilot.py --source prometheus --rugsnare cli/node_modules/.bin/rugsnare --contracts cli/node_modules/.bin/mcpdiff --diff paulo/dist/cli.js --out output
```

[Recorded CLI results](results.json) · [Executable comparison](pilot.py)
