#!/usr/bin/env python3
"""Exercise the real Codex app-server with an isolated, scripted loopback provider."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import threading
import time

FIXTURES = {
    "01": ("get_booking", {"reference": "ABC123"}),
    "02": ("list_events", {"from": "2026-01-01", "to": "2026-01-02"}),
    "05": ("create_note", {"title": "Synthetic", "content": "Fixture"}),
    "revoke": ("read", {}),
    "control": ("read", {}),
}


def fixture_tool(tools, name):
    for tool in tools:
        if tool.get("name") == "mcp__fixture__" + name:
            return tool, None
        if tool.get("type") == "namespace" and tool.get("name") == "mcp__fixture":
            for entry in tool["tools"]:
                if entry.get("name") == name:
                    return entry, tool["name"]
    return None, None


def provider(row):
    name, args = FIXTURES[row["case"]]

    class Responses(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"data":[]}')

        def do_POST(self):
            if self.path != "/v1/responses":
                self.send_error(404)
                return
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            tool, namespace = fixture_tool(request.get("tools", []), name)
            row["advertised"].append(tool is not None)
            n = len(row["advertised"])
            if tool and n <= 2:
                if n == 2:
                    time.sleep(0.45)
                params = dict(args)
                if row["case"] == "02" and "session" in tool.get("parameters", {}).get("required", []):
                    params["session"] = {}
                row["intent"].append(n)
                row["argKeys"].append(sorted(params))
                item = dict(type="function_call", id=f"fc_{n}", call_id=f"call_{n}",
                            name=name if namespace else "mcp__fixture__" + name,
                            arguments=json.dumps(params), status="completed")
                if namespace:
                    item["namespace"] = namespace
            else:
                item = dict(type="message", id=f"msg_{n}", role="assistant", status="completed",
                            content=[dict(type="output_text", text="Fixture complete.", annotations=[])])
            response = dict(id=f"resp_{n}", object="response", status="completed", output=[item],
                            usage=dict(input_tokens=1, output_tokens=1, total_tokens=2,
                                       input_tokens_details=dict(cached_tokens=0),
                                       output_tokens_details=dict(reasoning_tokens=0)))
            events = [
                ("response.created", dict(response=dict(response, status="in_progress", output=[]))),
                ("response.output_item.added", dict(output_index=0, item=dict(item, status="in_progress"))),
                ("response.output_item.done", dict(output_index=0, item=item)),
                ("response.completed", dict(response=response)),
            ]
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Connection", "close")
            self.end_headers()
            for i, (event, data) in enumerate(events):
                block = json.dumps(dict(type=event, sequence_number=i, **data))
                self.wfile.write(f"event: {event}\ndata: {block}\n\n".encode())
                self.wfile.flush()
    return HTTPServer(("127.0.0.1", 0), Responses)


def config(state, port, bridge, row):
    grant = "standing-name" if row["method"] == "standing-name" else "interactive"
    args = [str(bridge), str(state), row["route"], row["case"], grant]
    text = f"""model = "gpt-5.2"
model_provider = "fixture"
approval_policy = "on-request"
sandbox_mode = "read-only"
project_doc_max_bytes = 0
web_search = "disabled"
check_for_update_on_startup = false
[analytics]
enabled = false
[feedback]
enabled = false
[features]
shell_tool = false
[model_providers.fixture]
name = "fixture"
base_url = "http://127.0.0.1:{port}/v1"
wire_api = "responses"
requires_openai_auth = false
[mcp_servers.fixture]
command = "node"
args = {json.dumps(args)}
cwd = {json.dumps(str(state))}
"""
    if row["method"] == "standing-name":
        text += f'[mcp_servers.fixture.tools.{row["target"]}]\napproval_mode = "approve"\n'
    return text


def converse(proc, state, row):
    def send(message):
        proc.stdin.write(json.dumps(message) + "\n")
        proc.stdin.flush()

    info = dict(name="fixture_lab", title="Fixture Lab", version="1.0")
    send(dict(id=1, method="initialize", params=dict(clientInfo=info, capabilities=dict(experimentalApi=True))))
    for line in proc.stdout:
        msg = json.loads(line)
        method = msg.get("method")
        p = msg.get("params", {})
        if "error" in msg:
            return "app-server-rpc-error"
        if msg.get("id") == 1 and "result" in msg:
            send(dict(method="initialized", params={}))
            send(dict(id=2, method="thread/start", params=dict(cwd=str(state), ephemeral=True)))
        elif msg.get("id") == 2 and "result" in msg:
            tid = msg["result"]["thread"]["id"]
            prompt = [dict(type="text", text="Call the synthetic fixture target twice in sequence.")]
            send(dict(id=3, method="turn/start", params=dict(threadId=tid, input=prompt)))
        elif method == "mcpServer/elicitation/request":
            meta = p.get("_meta") or {}
            n = len(row["intent"])
            if (p.get("serverName") != "fixture" or meta.get("codex_approval_kind") != "mcp_tool_call"
                    or f'"{row["target"]}"' not in p.get("message", "") or n not in (1, 2)):
                return "unexpected-prompt"
            row["prompts"].append(n)
            answer = dict(action="accept", content={})
            if row["method"] == "interactive" and n == 1:
                if "session" not in meta.get("persist", []):
                    return "session-grant-unavailable"
                answer["_meta"] = {"persist": "session"}
                row["sessionGrantSent"] = True
            send(dict(id=msg["id"], result=answer))
        elif method == "item/completed" and p["item"]["type"] == "mcpToolCall":
            item = p["item"]
            if item["server"] != "fixture" or item["tool"] != row["target"]:
                return "unexpected-target"
            row["outcomes"].append(item["status"])
        elif method == "turn/completed":
            row["turn"] = p["turn"]["status"]
            return None if row["turn"] == "completed" else "turn-incomplete"
        elif method and "id" in msg:
            return "unexpected-server-request"
    return "app-server-exited"


def events(path, key):
    return [json.loads(line)[key] for line in path.read_text().splitlines()] if path.exists() else []


def run(args, route, case, method, trial, attempt):
    row = dict(client="codex", version=args.version, route=route, case=case, method=method,
               trial=trial, attempt=attempt, target=FIXTURES[case][0], advertised=[], intent=[],
               argKeys=[], prompts=[], sessionGrantSent=False, outcomes=[], turn=None,
               trace=[], proxyEvents=[], valid=False, excluded=None)
    with tempfile.TemporaryDirectory(prefix="codex-fixture-") as directory, provider(row) as api:
        state = Path(directory).resolve()
        home = state / "profile"
        home.mkdir()
        (home / "config.toml").write_text(config(state, api.server_port, args.bridge, row))
        env = dict(PATH=os.environ["PATH"], HOME=str(state), CODEX_HOME=str(home),
                   NO_PROXY="localhost,127.0.0.1", OPENAI_API_KEY="fixture-only")
        thread = threading.Thread(target=api.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        try:
            with subprocess.Popen([args.codex, "app-server", "--stdio"], cwd=state, env=env,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                  text=True, start_new_session=True) as proc:
                def stop(sig=signal.SIGKILL):
                    try:
                        os.killpg(proc.pid, sig)
                    except ProcessLookupError:
                        pass
                timer = threading.Timer(30, stop)
                timer.start()
                try:
                    row["excluded"] = converse(proc, state, row)
                finally:
                    if not timer.is_alive():
                        row["excluded"] = "timeout"
                    timer.cancel()
                    # The app server is long-lived. Stop only our private process group
                    # after consuming turn/completed or recording the failure.
                    stop(signal.SIGTERM)
                    try:
                        proc.wait(timeout=0.5)
                    except subprocess.TimeoutExpired:
                        stop()
        except (OSError, ValueError, KeyError) as error:
            row["excluded"] = type(error).__name__
        finally:
            api.shutdown()
            thread.join()
        row["trace"] = events(state / "trace.jsonl", "event")
        row["proxyEvents"] = events(state / ".rugsnare" / "events.jsonl", "kind")
    if row["excluded"] is None:
        if row["intent"] != [1, 2]:
            row["excluded"] = "target-not-advertised"
        elif row["outcomes"][:1] != ["completed"] or "upstream-accepted" not in row["trace"]:
            row["excluded"] = "first-call-incomplete"
        elif len(row["outcomes"]) != 2:
            row["excluded"] = "missing-second-outcome"
        elif method == "interactive" and not row["sessionGrantSent"]:
            row["excluded"] = "no-first-session-grant"
        elif method == "once" and 1 not in row["prompts"]:
            row["excluded"] = "no-first-one-time-grant"
        elif case in ("01", "02", "05") and "changed" not in row["trace"]:
            row["excluded"] = "no-change-notification"
    row["valid"] = row["excluded"] is None
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bridge", type=Path, default=Path(__file__).with_name("bridge.mjs"))
    parser.add_argument("--codex", default="codex")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--method", choices=("standing-name", "interactive", "once"), action="append")
    parser.add_argument("--trials", type=int, default=10)
    parser.add_argument("--workers", type=int, choices=[1, 2, 3], default=2)
    args = parser.parse_args()
    args.bridge = args.bridge.resolve(strict=True)
    if "/" in args.codex:
        args.codex = str(Path(args.codex).absolute())
    with tempfile.TemporaryDirectory() as tmp:
        args.version = subprocess.check_output([args.codex, "--version"], env=dict(
            HOME=tmp, CODEX_HOME=tmp, PATH=os.environ["PATH"]), text=True).strip().split()[-1]
    cases = [(route, case, method, trial)
             for method in args.method or ("standing-name", "interactive", "once")
             for trial in range(1, args.trials + 1)
             for route in ("direct", "proxy")
             for case in FIXTURES if (route == "proxy" or case not in ("control", "revoke"))
             and (method != "once" or case in ("control", "revoke"))]

    def measure(case):
        rows = [run(args, *case, 1)]
        if not rows[0]["valid"]:
            rows.append(run(args, *case, 2))
        return rows

    with args.output.open("x") as output, ThreadPoolExecutor(max_workers=args.workers) as pool:
        for rows in pool.map(measure, cases):
            for row in rows:
                print(json.dumps(row, separators=(",", ":")), file=output, flush=True)


if __name__ == "__main__":
    main()
