"""Only import known data files from the untrusted scan artifact."""
import json
import sys
from pathlib import Path

def require(condition):
    if not condition:
        raise ValueError("unexpected report data")

def stage(kind, source):
    feed = Path("drift-feed")
    weekly = Path("audits/WEEKLY.md")
    targets = {"weekly-drift-audit": [weekly],
               "drift-feed": [feed / "changes.jsonl", feed / "latest-snapshot.json"]}[kind]
    require(set(source.iterdir()) == {source / p.name for p in targets})
    reports = {}
    for dest in targets:
        item = source / dest.name
        require(not item.is_symlink() and item.is_file() and item.stat().st_size <= 16_777_216)
        require(not dest.is_symlink() and dest.is_file())
        data = item.read_bytes()
        text = data.decode("utf8")
        require(text and "\0" not in text)
        if dest == weekly:
            require(text.startswith("# MCP Drift Watch - weekly report\n"))
            require("| server | package | pinned -> latest | findings | status |" in text)
        elif dest.suffix == ".jsonl":
            old = dest.read_bytes()
            require(data.startswith(old))
            for line in data[len(old):].decode().splitlines():
                row = json.loads(line)
                require(isinstance(row, dict) and all(isinstance(row.get(k), str) for k in ("ts", "server", "type")))
        else:
            snapshot = json.loads(text)
            allowed = {entry["name"] for entry in json.loads((feed / "servers.json").read_text())}
            require(isinstance(snapshot, dict) and snapshot and snapshot.keys() <= allowed)
            for name, row in snapshot.items():
                require(row["server"] == name and isinstance(row["tools"], list))
                for tool in row["tools"]:
                    require(isinstance(tool["name"], str) and len(tool["hash"]) == 64)
        reports[dest] = data
    for dest, data in reports.items():
        dest.write_bytes(data)

if __name__ == "__main__":
    stage(sys.argv[1], Path(sys.argv[2]))
