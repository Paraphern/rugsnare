import json, os, subprocess, sys
requests = [
    {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"docker-smoke","version":"1"}}},
    {"jsonrpc":"2.0","method":"notifications/initialized"},
    {"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}},
]
wire = "".join(json.dumps(r)+"\n" for r in requests)
def call(command):
    run = subprocess.run(command, input=wire, text=True, capture_output=True, timeout=30, check=True)
    return {r["id"]:r["result"] for r in map(json.loads, run.stdout.splitlines())}
host=call(["node","product/src/mcp-server.js"])
image=call(["docker","run","--rm","-i",sys.argv[1]])
assert image[1]["serverInfo"]["version"] == os.environ["VERSION"], image[1]
assert image[1]["protocolVersion"] == host[1]["protocolVersion"]
assert sorted(t["name"] for t in image[2]["tools"]) == ["drift_feed_status","pins_report"]
assert image[2] == host[2]
print("Docker handshake and complete tool contracts verified:",os.environ["VERSION"])
