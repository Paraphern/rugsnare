"""Audit release provenance in locally projected ATR #727 JSONL metadata."""
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys

PIN = "59f353c5df1745f823c5b8e1b99b5bbe5fdb3fa97906064d907d827eaae13b95"


def strict_keys(items):
    result = dict(items)
    if len(result) != len(items):
        raise ValueError("duplicate JSON key")
    return result


def entries(path):
    with Path(path).open(encoding="utf-8") as lines:
        for line in lines:
            yield json.loads(line, object_pairs_hook=strict_keys)


def signature(record):
    return json.dumps(record, sort_keys=True, allow_nan=False)


def verify(rows, expected, key):
    # Compare complete typed records, including labels. Ordering is immaterial.
    seen = set()
    for row in rows:
        ident = key(row)
        if ident in seen:
            raise ValueError("duplicate identity")
        if ident not in expected or signature(row) != signature(expected[ident]):
            raise ValueError("unexpected identity or metadata")
        seen.add(ident)
    if len(seen) != len(expected):
        raise ValueError("incomplete projection")


def run(manifest_file, *external):
    raw = Path(manifest_file).read_bytes()
    if hashlib.sha256(raw).hexdigest() != PIN:
        raise ValueError("unexpected manifest SHA-256")
    manifest = json.loads(raw, object_pairs_hook=strict_keys)
    fixtures, pairs = manifest["fixtures"], manifest["pairs"]
    rows = [{"release_id": f["id"], "fixture_sha256": f["sha256"], **label}
            for f in fixtures for label in f["labels"]]
    tool_key = lambda row: (row["release_id"], row["index"])
    pair_key = lambda pair: pair["pair_id"]
    tool_map = {tool_key(row): row for row in rows}
    pair_map = {pair_key(pair): pair for pair in pairs}
    releases = {f["id"] for f in fixtures}
    if (len(releases), len(tool_map), len(pair_map)) != (270, 5824, 260):
        raise ValueError("source coverage")
    if {p[k] for p in pairs for k in ("from", "to")} != releases:
        raise ValueError("pair endpoint coverage")

    verify(reversed(rows), tool_map, tool_key)
    verify(reversed(pairs), pair_map, pair_key)
    by_hash = {(row["fixture_sha256"], row["index"]): row for row in rows}
    by_edge = {(p["from"], p["to"]): p for p in pairs}
    groups = Counter(f["sha256"] for f in fixtures)
    rejected = []
    for case, candidate, baseline, key in [
        ("collapsed-releases", by_hash.values(), tool_map, tool_key),
        ("duplicated-row", [*rows, rows[0]], tool_map, tool_key),
        ("missing-row", rows[1:], tool_map, tool_key),
        ("wrong-hash", [dict(rows[0], fixture_sha256="0" * 64), *rows[1:]], tool_map, tool_key),
        ("wrong-tool", [dict(rows[0], tool="other"), *rows[1:]], tool_map, tool_key),
        ("boolean-index", [dict(rows[0], index=False), *rows[1:]], tool_map, tool_key),
        ("changed-label", [dict(rows[0], label="other"), *rows[1:]], tool_map, tool_key),
        ("collapsed-arms", by_edge.values(), pair_map, pair_key),
        ("reversed-edge", [{**pairs[0], "from":pairs[0]["to"], "to":pairs[0]["from"]}, *pairs[1:]], pair_map, pair_key),
    ]:
        try:
            verify(candidate, baseline, key)
        except ValueError:
            rejected.append(case)
        else:
            raise ValueError(f"mutation passed: {case}")
    if external:
        tools_file, pairs_file = external
        verify(entries(tools_file), tool_map, tool_key)
        verify(entries(pairs_file), pair_map, pair_key)
    return {
        "input": "supplied-metadata" if external else "manifest-only",
        "source_sha256": PIN, "release_ids": len(releases), "fixture_digests": len(groups),
        "repeated_digest_groups": sum(n > 1 for n in groups.values()),
        "releases_with_shared_digest": sum(n for n in groups.values() if n > 1),
        "release_index_rows": len(tool_map), "digest_index_rows": len(by_hash),
        "rows_lost_if_keyed_by_digest_index": len(tool_map) - len(by_hash),
        "pair_ids": len(pair_map), "directed_edges": len(by_edge),
        "rejected_mutations": rejected,
    }


if __name__ == "__main__":
    if len(sys.argv) not in (2, 4):
        raise SystemExit("usage: python3 check.py manifest.json [rows.jsonl pairs.jsonl]")
    print(json.dumps(run(*sys.argv[1:]), indent=2))
