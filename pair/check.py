"""Run from the root of the RugSnare checkout. Native CLI, isolated local copies."""
import errno
import hashlib
import json
import os
from pathlib import Path
import selectors
import shutil
import stat
import subprocess
import tempfile

if not __debug__ or os.geteuid() == 0:
    raise RuntimeError("Run as a non-root user without Python optimization.")

EMPTY = b'{"version":1,"revoked":[]}'
DENY = b'{"version":1,"revoked":[{"server":"fixture","tool":"read"}]}'
TOOL = {"name":"read","arguments":{}}
D = "tool-revoked"
U = "revocation-state-unavailable"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def stamp(file):
    s = file.stat()
    return s.st_dev, s.st_ino, s.st_size, stat.S_IMODE(s.st_mode), s.st_mtime_ns, s.st_ctime_ns


def node_check(root, state, filename, js):
    url = (root / "product/src" / filename).as_uri()
    cmd = ["node", "--input-type=module", "-e", "import * as lib from " + json.dumps(url) + ";\n" + js]
    return subprocess.check_output(cmd, cwd=state, text=True).strip()


def rowset(file):
    return [json.loads(x) for x in file.read_text().splitlines()] if file.exists() else []


def wire(num, method="tools/call", params=TOOL):
    msg = dict(jsonrpc="2.0", id=num, method=method, params=params)
    return json.dumps(msg, separators=(",", ":")).encode() + b"\n"


def rpc(proc, data):
    assert proc.poll() is None
    assert proc.stdin.write(data) == len(data)
    proc.stdin.flush()
    with selectors.DefaultSelector() as sel:
        sel.register(proc.stdout, selectors.EVENT_READ)
        if not sel.select(8):
            raise TimeoutError("No RPC response")
        response = json.loads(proc.stdout.readline())
    assert response["id"] == json.loads(data)["id"]
    return response


def pair(root, trial, order):
    state = root / ("state-" + order + "-" + str(trial))
    state.mkdir()
    harness = root / "repro/access"
    subprocess.run(["node", harness/"seed.mjs", state], check=True, cwd=state)
    cfg = state / ".rugsnare"
    rules, events = cfg/"revocations.json", cfg/"events.jsonl"
    signed = {f:f.read_bytes() for f in (cfg/"pins.json", cfg/"pins.sig")}
    def check_signature():
        assert all(f.read_bytes() == value for f, value in signed.items())
        assert node_check(root, state, "receipts.js", "console.log(lib.verifyPinsFile().status)") == "ok"

    check_signature()
    rules.write_bytes(EMPTY)
    rules.chmod(0o600)
    start = stamp(rules)
    procs, logs, sessions = {}, {}, {}
    observations = {"A": [], "B": []}
    pin_hashes = set()

    def call(side, data, expected, total):
        n = len(rowset(events))
        reply = rpc(procs[side], data)
        fresh = [x for x in rowset(events)[n:] if x["kind"] in ("call-dispatched", "revocation-block")]
        assert len(fresh) == 1
        e = fresh[0]
        assert e["mode"] == "enforce" and e["tool"] == "read" and e["server"] == "fixture"
        assert e["proxySessionId"] == sessions.setdefault(side, e["proxySessionId"])
        assert e["approvedPinHash"]
        pin_hashes.add(e["approvedPinHash"])
        if expected == "ok":
            assert e["kind"] == "call-dispatched"
            assert reply["result"]["content"][0]["text"] == "synthetic result"
        else:
            assert e["kind"] == "revocation-block" and e["reason"] == expected
            err = reply["error"]
            assert err["code"] == -32603
            assert err["data"]["outcome"] == "blocked" and err["data"]["reason"] == expected
        counts = [x["count"] for x in rowset(logs[side])]
        assert counts == list(range(1, total+1))
        observations[side].append(dict(id=reply["id"], wire_sha256=sha(data), status=expected,
                                       event=e["kind"], received=len(counts)))

    try:
        for side in "AB":
            target = state / ("server-" + side)
            target.mkdir()
            logs[side] = target / "dispatches.jsonl"
            cmd = ["node", root/"product/src/cli.js", "run", "--name", "fixture", "--mode", "enforce",
                   "--approval-max-age", "60", "--", "node", harness/"stub.mjs", "control", target]
            procs[side] = subprocess.Popen(cmd, cwd=state, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        assert procs["A"].pid != procs["B"].pid
        for side in "AB":
            assert "result" in rpc(procs[side], wire(1, "initialize", {}))
            catalog = rpc(procs[side], wire(2, "tools/list", {}))
            assert catalog["result"]["tools"][0]["name"] == "read"
            call(side, wire(3), "ok", 1)
        assert len(set(sessions.values())) == 2
        assert stamp(rules) == start and rules.read_bytes() == EMPTY
        assert not logs["A"].samefile(logs["B"])

        # Only A makes a tool call during the permission failure.
        rules.chmod(0o000)
        try:
            assert stat.S_IMODE(rules.stat().st_mode) == 0
            try:
                rules.read_bytes()
            except PermissionError as exc:
                assert exc.errno == errno.EACCES
            else:
                raise RuntimeError("The user can read a chmod 000 file")
            probe = """
            if (process.geteuid()===0) process.exit(1)
            try { lib.readPolicyFile('.rugsnare/revocations.json') }
            catch(e) { if(e.code==='EACCES'){ console.log(e.code); process.exit(0) } }
            process.exit(1)
            """
            assert node_check(root, state, "revocations.js", probe) == "EACCES"
            call("A", wire(4), U, 1)
        finally:
            rules.chmod(0o600)
        assert rules.read_bytes() == EMPTY and stamp(rules)[:5] == start[:5]

        # Preserve the original inode, temporarily replace the shared path with a valid denial.
        saved, deny = cfg/"original", cfg/"temporary-denial"
        os.link(rules, saved)
        deny.write_bytes(DENY)
        deny.chmod(0o600)
        deny.replace(rules)
        try:
            assert rules.read_bytes() == DENY
            call("B", wire(4), D, 1)
        finally:
            saved.replace(rules)
        check_signature()

        # Both sessions see the exact same path and file again, with no writes between calls.
        restored = stamp(rules)
        assert restored[:5] == start[:5] and restored[3] == 0o600
        def verify_restored():
            assert stamp(rules) == restored and rules.read_bytes() == EMPTY
            assert all(f.read_bytes() == value for f, value in signed.items())

        payload = wire(5)
        for side in order:
            verify_restored()
            call(side, payload, "ok" if side == "A" else D, 2 if side == "A" else 1)
            verify_restored()
        assert len(pin_hashes) == 1
        assert observations["A"][-1]["wire_sha256"] == observations["B"][-1]["wire_sha256"]
        assert all(p.poll() is None for p in procs.values())
        check_signature()
        verify_restored()
    finally:
        for p in procs.values():
            p.stdin.close()
        for p in procs.values():
            try:
                p.wait(timeout=3)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()
            p.stdout.close()
    assert [rowset(logs[s]) for s in "AB"] == [[{"count":1},{"count":2}],[{"count":1}]]
    return dict(trial=trial, third_order=order, shared_signed_pin_verified=True,
                approved_pin_hash=next(iter(pin_hashes)), distinct_sessions=True,
                python_read="EACCES", node_readPolicyFile="EACCES",
                rules_sha256=sha(EMPTY), unchanged_during_third_calls=True,
                restored_original_inode=True, mode="0600", calls=observations)


with tempfile.TemporaryDirectory() as work:
    root = Path(work).resolve()
    for folder in ("product", "repro/access"):
        shutil.copytree(folder, root/folder)
    assert json.loads((root/"product/package.json").read_text())["version"] == "1.8.0"
    for trial in range(1,4):
        for order in ["AB","BA"]:
            print(json.dumps(pair(root, trial, order)), flush=True)
