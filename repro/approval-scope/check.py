"""Optional independent check of the fixture labels and saved dispatch counts."""
import json
from pathlib import Path
import subprocess

from jsonschema import Draft202012Validator

if not __debug__:
    raise RuntimeError("Run the checker without Python optimization")

base = Path(__file__).resolve().parent
cases = json.loads(subprocess.check_output([
    "node", "--input-type=module", "-e",
    "import { cases } from './cases.mjs'; console.log(JSON.stringify(cases))"
], cwd=base))
labels = {}
unknown = []
for case in cases:
    for side, expected in (("before", "previous"), ("after", "current")):
        schema = case[side]["inputSchema"]
        Draft202012Validator.check_schema(schema)
        validate = Draft202012Validator(schema)
        for i, probe in enumerate(case["probes"]):
            key = (case["name"] + "/" + str(i), expected)
            observed = "accepted" if validate.is_valid(probe["args"]) else "rejected"
            if probe[expected] == "unknown":
                unknown.append((key, observed))
            else:
                assert probe[expected] == observed, key
            assert key not in labels
            labels[key] = probe[expected]

assert unknown == [(("unverified/0", "current"), "accepted")]
assert len(labels) == 42
report = json.loads((base / "expected.json").read_text(encoding="utf-8"))
assert len(cases) == report["definitions"] == 15
assert set(report["profiles"]) == {"strict", "reviewed-text"}
for mode, profile in report["profiles"].items():
    rows = profile["rows"]
    assert {r["id"] for r in rows} == {key[0] for key in labels}
    assert len(rows) == 21
    allowed = {"constant/0", "key_order/0"}
    if mode == "reviewed-text":
        allowed.update({"period/0", "space/0"})
    counts = {}
    for row in rows:
        key = row["id"]
        for side in ("previous", "current"):
            assert row[side] == labels[key, side]
        assert row["sent"] == int(key in allowed)
        pair = row["previous"] + "/" + row["current"]
        bucket = counts.setdefault(pair, {"attempted": 0, "forwarded": 0})
        bucket["attempted"] += 1
        bucket["forwarded"] += row["sent"]
    assert counts == profile["countsPerTransport"]
    assert profile["forwardedWithNewBaseline"] == [r["id"] for r in rows if r["current"] == "accepted"]
print("41 supported verdicts agree. One explicit unknown. Both dispatch summaries match their rows.")
