"""Check the release MCPB against the checkout and exercise both local tools."""
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "product/package.json").read_bytes())["version"]
DEFAULT = ROOT / f"site/download/rugsnare-{VERSION}.mcpb"


def check_files(path, dest):
    with ZipFile(path) as archive:
        files = archive.namelist()
        assert len(set(files)) == len(files) and archive.testzip() is None
        assert {"package.json", "manifest.json", "icon.png", "server/mcp-server.js"} <= set(files)
        for key in files:
            if key in {"package.json", "manifest.json", "icon.png"}:
                source = ROOT / "smithery" / key
            else:
                leaf = key.removeprefix("server/")
                assert leaf.isascii() and all(c.isalnum() or c in ".-_" for c in leaf)
                assert key == "server/" + leaf and leaf.endswith(".js")
                source = ROOT / "product/src" / leaf
            data = archive.read(key)
            assert data == source.read_bytes(), key
            assert data == (ROOT / "smithery" / key).read_bytes(), key
            target = dest / key
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        manifest = json.loads(archive.read("manifest.json"))
        package = json.loads(archive.read("package.json"))
    assert manifest["version"] == package["version"] == VERSION
    assert manifest["name"] == "rugsnare" and package["type"] == "module"
    assert manifest["server"]["entry_point"] == package["main"] == "server/mcp-server.js"
    config = manifest["server"]["mcp_config"]
    assert config == {"command": "node", "args": ["${__dirname}/server/mcp-server.js"]}
    return [config["command"], config["args"][0].replace("${__dirname}", str(dest))], len(files)


def run(command, project):
    requests = [
        {"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "local-smoke", "version": "1"}}},
        {"method": "notifications/initialized"},
        {"id": 2, "method": "tools/list", "params": {}},
        {"id": 3, "method": "tools/call", "params": {"name": "pins_report", "arguments": {}}},
        {"id": 4, "method": "tools/call", "params": {"name": "drift_feed_status", "arguments": {"server": "sample"}}},
    ]
    wire = "".join(json.dumps({"jsonrpc": "2.0", **r}) + "\n" for r in requests)
    env = {k: os.environ[k] for k in ("PATH", "SystemRoot") if k in os.environ}
    env.update(HOME=str(project), USERPROFILE=str(project))
    p = subprocess.run(command, input=wire, cwd=project, text=True, capture_output=True,
                       check=True, timeout=30, encoding="utf-8", env=env)
    messages = [json.loads(line) for line in p.stdout.splitlines()]
    assert len(messages) == 4 and all(msg["jsonrpc"] == "2.0" for msg in messages)
    result = {msg["id"]: msg["result"] for msg in messages}
    assert result[1]["protocolVersion"] == "2025-06-18"
    assert result[1]["serverInfo"] == {"name": "rugsnare", "version": VERSION}
    names = sorted(t["name"] for t in result[2]["tools"])
    assert names == ["drift_feed_status", "pins_report"]
    assert result[3]["content"] == [{"type": "text", "text": "demo: 2 tool(s) pinned, 1 approved, 1 awaiting review"}]
    assert result[4]["content"] == [{"type": "text", "text": "sample: v1.2.3, 1 tools"}]
    return result


def verify(path):
    if not __debug__:
        raise RuntimeError("Run with assertions enabled")
    with tempfile.TemporaryDirectory(prefix="rugsnare-mcpb-") as work:
        base = Path(work)
        launch, count = check_files(path, base / "installed extension")
        project = base / "test project"
        pins = project / ".rugsnare/pins.json"
        feed = project / "drift-feed/latest-snapshot.json"
        pins.parent.mkdir(parents=True)
        feed.parent.mkdir(parents=True)
        pins.write_text(json.dumps({"version": 1, "servers": {"demo": {"tools": {
            "one": {"approved": True}, "two": {"approved": False}}}}}), encoding="utf-8")
        feed.write_text(json.dumps({"sample": {"version": "1.2.3", "tools": ["one"]},
                                    "other": {"version": "1.0", "tools": []}}), encoding="utf-8")

        def state():
            return {f.relative_to(project): f.read_bytes() for f in project.rglob("*") if f.is_file()}

        snapshot = state()
        expected = run(["node", str(ROOT / "product/src/mcp-server.js")], project)
        for command in [launch, ["node", str(ROOT / "smithery/server/index.js")],
                        ["node", str(ROOT / "product/src/cli.js"), "mcp"]]:
            assert run(command, project) == expected
            assert state() == snapshot
    print(json.dumps({"version": VERSION, "sha256": sha256(path.read_bytes()).hexdigest(),
                      "bytes": path.stat().st_size, "files": count, "handshakes": 4,
                      "matchingCatalogs": 4, "localCalls": 8, "fixtureUnchanged": True}))


if __name__ == "__main__":
    if len(sys.argv) > 2:
        raise SystemExit("Usage: python3 tools/verify-mcpb.py [release.mcpb]")
    verify(Path(sys.argv[1]) if len(sys.argv) == 2 else DEFAULT)
