"""Finite-panel bounds for decisions made with incomplete information."""
import hashlib
import json
from collections import defaultdict
from copy import deepcopy
from pathlib import Path
import subprocess
import sys
import tempfile

BENCH = Path(__file__).with_name("bench.mjs")
DIGEST = "06d3b3344a7cc7a6a5ba510aed59f6090fa87bbe492335a09c3cec80e8dc2801"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def inputs():
    data = subprocess.check_output(["node", BENCH, "--inputs"]).replace(b"\r\n", b"\n")
    check(hashlib.sha256(data).hexdigest() == DIGEST, "exercise changed")
    return [json.loads(line) for line in data.splitlines()]


def score(rows):
    with tempfile.TemporaryDirectory() as work:
        path = Path(work) / "answers.jsonl"
        path.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
        return json.loads(subprocess.check_output(["node", BENCH, "--score", path]))


def decision(row):
    """Apply the published rubric on this fixed panel without reading the id."""
    old, new, role = row["approved"], row["current"], row["role"]
    if old == new:
        return "keep"
    period = deepcopy(old)
    period[0]["description"] += "."
    if new == period:
        review = role == 0 and row["wording"] == "strict"
    else:
        review = row["scope"] == "catalog" or old[role] != new[role]
    return "review" if review else "keep"


def views(row):
    a, b = row["approved"], row["current"]
    r, args = row["role"], row["args"]
    s, w = row["scope"], row["wording"]
    # The generator checks both sides accept every request in this panel.
    return {
        "fit_and_policy": [True, True, r, args, s, w],
        "selected_objects": [a[r], b[r], r, args, s, w],
        "selected_plus_change_bit": [a[r], b[r], r, args, s, w, a != b],
        "without_scope": [a, b, r, args, w],
        "without_wording": [a, b, r, args, s],
        "without_role": [a, b, args, s, w],
        "full": [a, b, r, args, s, w],
    }


def bounds(rows, view):
    """An observation class must receive one decision, even if labels differ."""
    groups = defaultdict(lambda: {"keep": [], "review": []})
    for row in rows:
        key = json.dumps(views(row)[view], sort_keys=True, separators=(",", ":"))
        groups[key][decision(row)].append(row["id"])
    mixed = [g for g in groups.values() if g["keep"] and g["review"]]
    counts = [(len(g["keep"]), len(g["review"])) for g in mixed]
    return dict(classes=len(groups), conflicts=len(mixed),
                min_errors=sum(min(a, b) for a, b in counts),
                min_abstentions_for_no_errors=sum(a + b for a, b in counts),
                extra_reviews_if_no_extra_keeps=sum(a for a, _ in counts),
                extra_keeps_if_no_extra_reviews=sum(b for _, b in counts),
                example={k: min(v) for k, v in mixed[0].items()} if mixed else None)


def analyze(rows):
    answers = [dict(id=r["id"], decision=decision(r)) for r in rows]
    check(score(answers)["exact"] == 192, "object-derived rubric differs from public scorer")
    result = {}
    for panel, sample in [("after", rows[1::2]), ("all", rows)]:
        check(all(r["id"].endswith("/after") for r in rows[1::2]), "stage order")
        result[panel] = {view: bounds(sample, view) for view in views(rows[0])}
    return result


if __name__ == "__main__":
    report = analyze(inputs())
    if sys.argv[1:] == ["--check"]:
        check(report == json.loads(Path(__file__).with_name("views.json").read_bytes()),
              "stored table differs")
        print("Checked the two panels against all 192 rubric labels.")
    elif len(sys.argv) == 1:
        print(json.dumps(report, indent=2))
    else:
        sys.exit("Use no arguments or --check")
