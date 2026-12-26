"""Export the open exercise, commit a run without scoring, or verify and compare it."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import views

check = views.check


def sha(data):
    return hashlib.sha256(data).hexdigest()


def unique(entries):
    check(len(entries) == len(dict(entries)), "duplicate JSON key")
    return dict(entries)


def prepare(original):
    index = {sha(("review-v1/" + row["id"]).encode())[:24]: row for row in original}
    check(len(index) == len(original) == 192, "id collision or missing input")
    # Keep object insertion order for text-based controls. Never export the source id.
    data = "".join(json.dumps(dict(index[k], id=k), separators=(",", ":")) + "\n"
                   for k in sorted(index)).encode()
    return data, index


def freeze(original, answers, log):
    panel, index = prepare(original)
    check(bool(log.strip()), "empty method record")
    mapped = {}
    for line in answers.decode("utf-8").splitlines():
        obj = json.loads(line, object_pairs_hook=unique)
        check(type(obj) is dict and set(obj) == {"id", "decision"}, "row shape")
        key = obj["id"]
        check(type(key) is str and key in index and key not in mapped, "unknown or repeated id")
        check(obj["decision"] in ("review", "keep", "unknown"), "invalid decision")
        mapped[key] = obj["decision"]
    check(len(mapped) == len(index), "missing answers")
    record = dict(edition="review-v1", panel=sha(panel), answers=sha(answers), method=sha(log),
                  scorer=sha(views.BENCH.read_bytes()), coordinator=sha(Path(__file__).read_bytes()),
                  rubric=sha(Path(views.__file__).read_bytes()))
    digest = sha(json.dumps(record, sort_keys=True, separators=(",", ":")).encode())
    return digest, record, mapped, index


def compare(original, answers, log, prior):
    digest, record, mapped, index = freeze(original, answers, log)
    check(digest == prior, "run differs from prior commitment")
    labels = [dict(id=r["id"], decision=views.decision(r)) for r in original]
    check(views.score(labels)["exact"] == len(original), "reference differs from public scorer")
    rows, differences = [], []
    for key in sorted(index):
        row = index[key]
        predicted = mapped[key]
        target = views.decision(row)
        rows.append(dict(id=row["id"], decision=predicted))
        if predicted != target:
            differences.append(dict(id=key, source=row["id"], observed=predicted, expected=target))
    summary = views.score(rows)
    check(summary["exact"] + len(differences) == len(rows), "rubric disagreement")
    return dict(commitment=digest, hashes=record, summary=summary, differences=differences)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="action", required=True)
    modes.add_parser("export")
    for mode in ("freeze", "compare"):
        cmd = modes.add_parser(mode)
        cmd.add_argument("answers", type=Path)
        cmd.add_argument("log", type=Path)
        if mode == "compare":
            cmd.add_argument("prior")
    args = parser.parse_args()
    original = views.inputs()
    if args.action == "export":
        sys.stdout.buffer.write(prepare(original)[0])
        return
    data = original, args.answers.read_bytes(), args.log.read_bytes()
    if args.action == "freeze":
        print(freeze(*data)[0])
    else:
        print(json.dumps(compare(*data, args.prior), indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RecursionError) as err:
        sys.exit(f"Stopped: {err}")
