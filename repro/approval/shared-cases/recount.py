"""Recount the §4.2 subset of the recorded 1.8.0 matrix using only local files."""
from collections import Counter
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
RECORDS = HERE.parent / "results-1.8.0"
CHECKER = HERE.parents[1] / "client-matrix" / "check.py"


def main():
    stream = subprocess.check_output(
        [sys.executable, "-I", str(CHECKER), "--dir", str(RECORDS), "--jsonl"],
        text=True,
    )
    counts = Counter()
    for line in stream.splitlines():
        row = json.loads(line)
        if row["case"] not in ("01", "02", "05"):
            continue
        key = (row["case"], row["route"])
        outcomes = (row["mockAccepted"], row["proxyDenial"] is not None, not row["clientSentCall"])
        if sum(outcomes) != 1:
            raise ValueError(f"Unresolved or conflicting outcome for {key}")
        counts[key, "sessions"] += 1
        counts[key, "accepted"] += int(row["mockAccepted"])
        counts[key, "denied"] += int(row["proxyDenial"] is not None)
        counts[key, "no_call"] += int(not row["clientSentCall"])
        counts[key, "refetched_no_call"] += int(row["hostRefetched"] and not row["clientSentCall"])
        counts[key, "late"] += int(row["hostRefetched"] and row["hostRefetchedBeforeSecondCall"] is False)

    columns = ["sessions", "accepted", "denied", "no_call", "refetched_no_call", "late"]
    print("case route", *columns)
    for case in ("01", "02", "05"):
        for route in ("direct", "proxy"):
            key = (case, route)
            values = [counts[key, column] for column in columns]
            if values[0] != 60:
                raise ValueError(f"Check coverage for {key}")
            print(*key, *values)


if __name__ == "__main__":
    main()
