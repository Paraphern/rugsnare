"""Summarize client refetch order using the existing pinned-trial validator."""
import argparse
import csv
from collections import Counter, defaultdict
from pathlib import Path
import runpy
import sys

HERE = Path(__file__).resolve().parent
MATRIX = runpy.run_path(str(HERE.parents[1] / "client-matrix/check.py"))
REFERENCE = HERE.parent / "results-1.8.0"
ORDER = ("before", "after_only", "no_refetch", "no_second_call")


def position(row):
    if not row["clientSentCall"]:
        return "no_second_call"
    if row["hostRefetchedBeforeSecondCall"] is True:
        return "before"
    if row["hostRefetchedBeforeSecondCall"] is not False:
        raise ValueError("unobserved order")
    if row["hostRefetched"] is None:
        raise ValueError("unobserved client list")
    return "after_only" if row["hostRefetched"] else "no_refetch"


def recount(rows, detail=False):
    totals = defaultdict(Counter)
    for row in rows:
        case = row["case"]
        if case not in ("01", "02", "05"):
            continue
        category = "order-control" if case == "05" else "contract-edit"
        key = (row["client"], row["version"], row["route"], category)
        if detail:
            key += (case, row["approvalMethod"])
        c = totals[key]
        c["n"] += 1
        c[position(row)] += 1
        c["explicit_denial"] += row["proxyDenial"] is not None
        c["accepted"] += row["mockAccepted"]
    return totals


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dir", default=REFERENCE, type=Path)
    parser.add_argument("--client", choices=list(MATRIX["VERSIONS"]))
    parser.add_argument("--detail", action="store_true")
    args = parser.parse_args()
    clients = [args.client] if args.client else list(MATRIX["VERSIONS"])
    groups = recount(MATRIX["check"](args.dir, clients), args.detail)
    counts = ["n", *ORDER, "explicit_denial", "accepted"]
    keys = ["client", "version", "route", "condition"]
    if args.detail:
        keys.extend(["case", "grant"])
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow([*keys, *counts])
    for key, c in sorted(groups.items()):
        writer.writerow([*key, *(c[name] for name in counts)])


if __name__ == "__main__":
    main()
