"""Independent, offline reader for rugsnare.approval/1 vectors."""
from hashlib import sha256
import json
from pathlib import Path

FORMAT = "rugsnare.approval/1"
FIELDS = {"upstream", "originalName", "scope", "target", "policyRevision"}


def require(condition):
    if not condition:
        raise ValueError("unsupported reviewed tool binding")


def identifier(value):
    return (isinstance(value, str) and value.strip(" ") != ""
            and all(ord(c) >= 32 and ord(c) != 127 for c in value))


def canonical(value, depth=0):
    require(depth <= 64)
    if isinstance(value, dict):
        # ECMAScript compares key strings by UTF-16 code unit. Python's
        # default sort uses Unicode code points and differs for some keys.
        keys = sorted(value, key=lambda key: key.encode("utf-16-be"))
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" +
                              canonical(value[k], depth + 1) for k in keys) + "}"
    if isinstance(value, list):
        return "[" + ",".join(canonical(v, depth + 1) for v in value) + "]"
    require(value is None or isinstance(value, (str, bool)) or
            (isinstance(value, int) and abs(value) <= 9007199254740991))
    return json.dumps(value, ensure_ascii=False)


def digest(record):
    require(isinstance(record, dict) and record.keys() == FIELDS | {"tool"})
    require(all(identifier(record[k]) for k in FIELDS))
    tool = record["tool"]
    require(isinstance(tool, dict) and identifier(tool.get("name")))
    require(isinstance(tool.get("inputSchema"), dict))
    require("outputSchema" not in tool or isinstance(tool["outputSchema"], dict))
    require("description" not in tool or isinstance(tool["description"], str))
    payload = canonical({"format": FORMAT, **record}).encode("utf-8")
    return sha256(payload).hexdigest()


def unique(pairs):
    require(len(pairs) == len(dict(pairs)))
    return dict(pairs)


def main():
    data = json.loads(Path(__file__).with_name("vectors.json").read_text(encoding="utf-8"),
                      object_pairs_hook=unique)
    require(data["format"] == FORMAT)
    valid = rejected = 0
    for case in data["cases"]:
        try:
            actual = digest(case["record"])
            valid += 1
        except ValueError:
            actual = None
            rejected += 1
        if actual != case["expected"]:
            raise SystemExit("Digest mismatch in " + case["id"])
    require(valid and rejected)
    print(f"{FORMAT}: {valid} matching digests, {rejected} expected rejections")


if __name__ == "__main__":
    main()
