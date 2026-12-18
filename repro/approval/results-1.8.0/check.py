"""Check the frozen release measurements offline with the shared validators."""
import csv
import io
import json
from pathlib import Path
import runpy
import subprocess
import sys

HERE = Path(__file__).resolve().parent
REPRO = HERE.parents[1]
MATRIX = REPRO / "client-matrix" / "check.py"


def require(condition, label):
    if not condition:
        raise ValueError(label)


def matrix(*args):
    return subprocess.check_output(
        [sys.executable, MATRIX, "--dir", HERE, *args], text=True
    )


def main():
    summary = matrix()
    require(summary == (HERE / "summary.csv").read_text(), "summary.csv differs")
    rows = [json.loads(line) for line in matrix("--jsonl").splitlines()]
    require(len(rows) == 540 and len(list(csv.DictReader(io.StringIO(summary)))) == 54,
            "matrix coverage")
    for row in rows:
        direct = row["route"] == "direct"
        changed = row["case"] in {"01", "02"}
        denied = row["proxyDenial"] is not None
        if row["approvalMethod"] == "interactive":
            require(row["initialApprovalRequested"] and row["approvalRequested"] is False,
                    "remembered approval prompts")
        if changed and not direct:
            require(row["proxyRefetched"] and row["quarantined"] and not row["mockAccepted"],
                    "drift quarantine")
            require((denied and row["proxyDenial"] == "quarantine-call-block")
                    or (not row["secondIntent"] and not row["clientSentCall"]
                        and not row["advertisedOnSecondRequest"]),
                    "unexplained non-delivery")
        elif row["case"] == "revoke":
            require(row["proxyDenial"] == "revocation-block" and not row["mockAccepted"],
                    "revocation")
        else:
            require(row["mockAccepted"] and not denied, "expected delivery")
        if row["approvalMethod"] == "once":
            require(row["initialApprovalRequested"] and row["approvalRequested"],
                    "one-time approval prompts")

    # These are assertions about this fixed recording. A new run can have different timing.
    late = {(r["client"], r["approvalMethod"], r["case"], r["trial"]) for r in rows
            if r["route"] == "proxy" and r["definitionChanged"] and r["hostRefetched"]
            and r["hostRefetchedBeforeSecondCall"] is False}
    require(late == {("copilot", "standing-name", "01", n) for n in (4, 5)},
            "late client refetches")
    attempts = [json.loads(line) for line in (HERE / "copilot.jsonl").read_text().splitlines()]
    excluded = [r for r in attempts if not r["valid"]]
    require(len(excluded) == 9 and all(r["excluded"] == "incomplete-first-prompt"
            and not r["promptCount"] and "client-call" not in r["trace"] for r in excluded),
            "exclusions before the first prompt")
    for r in attempts:
        if r["valid"] and r["route"] == "direct" and r["case"] in {"01", "02"}:
            field = "advertisedEditedDescription" if r["case"] == "01" else "advertisedSessionRequired"
            require(r[field] == [False, True], "edited tool in Copilot's second model request")

    # Count explicit errors separately from requests the client never sent.
    for client in ("claude", "copilot", "codex"):
        drift = [r for r in rows if r["client"] == client and r["case"] in {"01", "02"}]
        remembered = [r for r in drift if r["route"] == "direct"
                      and r["approvalMethod"] == "interactive"]
        proxy = [r for r in drift if r["route"] == "proxy"]
        require(len(remembered) == 20 and len(proxy) == 40, "drift trials")
        require(all(r["hostRefetchedBeforeSecondCall"] == (client != "codex")
                    for r in drift if r["route"] == "direct"), "direct refetch counts")
        require(sum(bool(r["proxyDenial"]) for r in proxy) == (2 if client == "copilot" else 40),
                "explicit denials")
        print(client, "direct remembered refetches before call",
              sum(r["hostRefetchedBeforeSecondCall"] for r in remembered), "/", len(remembered),
              "proxy denials", sum(bool(r["proxyDenial"]) for r in proxy),
              "no second intent", sum(not r["secondIntent"] for r in proxy))

    for fixture, recording in (("target-clients", "target-stdio.jsonl"),
                               ("target-http", "target-http.jsonl")):
        validator = runpy.run_path(str(REPRO / fixture / "replay.py"))
        validator["check"](HERE / recording, 10)
    print("Verified 720 completed sessions. No clients or model services were started.")


if __name__ == "__main__":
    main()
