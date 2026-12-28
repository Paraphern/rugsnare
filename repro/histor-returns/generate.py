#!/usr/bin/env python3
"""Regenerate the anonymous RugSnare return fixture from a local HISTOR snapshot.

Python 3.9+ and the standard library only. No network or tool calls.
Input: alexar76, HISTOR 2026-10-20, doi:10.5281/zenodo.23512760 (CC BY 4.0).
Output: groups of change categories. No original names, schemas or identifiers.
"""
import argparse
import gzip
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

MANIFEST = "a7bfc9e09ab9782157ad6c7a4bb136477609746a7e7e6f9c6695ea2012e926fc"
SOURCE = {
    "dataset": "HISTOR",
    "author": "alexar76",
    "snapshot": "2026-10-20",
    "doi": "10.5281/zenodo.23512760",
    "license": "CC-BY-4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
    "manifestSha256": MANIFEST,
    "adaptation": "RugSnare grouped comparable returns by event, kept only changed field categories and assigned synthetic IDs.",
}
FIELDS = (("description", "text"), ("inputSchema", "input"), ("outputSchema", "output"))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def rows(root, files, name):
    """Check compressed bytes before parsing the bounded, frozen input."""
    info = files[name]
    with (root / name).open("rb") as stream:
        require(stream.seek(0, 2) == info["bytes"], f"{name} size mismatch")
        stream.seek(0)
        digest = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
        require(digest.hexdigest() == info["sha256"], f"{name} SHA-256 mismatch")
        stream.seek(0)
        with gzip.GzipFile(fileobj=stream) as data:
            count = 0
            for count, line in enumerate(data, 1):
                yield json.loads(line)
            require(count == info["rows"], f"{name} row count mismatch")


def comparable_groups(root, files):
    # Include delisted servers. Scope a disappearance by both server and name.
    servers = {s["id"] for s in rows(root, files, "servers.jsonl.gz")}
    changes = []
    for row in rows(root, files, "changes.jsonl.gz"):
        require(row["serverId"] in servers, "Unknown server in change log")
        summary = json.loads(row["summaryJson"])
        changes.append((row["observedAt"], row["id"], row["serverId"],
                        row["fromToolSetDigest"], row["toToolSetDigest"],
                        summary["removed"], summary["added"]))
    gone = {}
    groups = []
    skipped = 0
    for _, _, server, before, after, removed, added in sorted(changes):
        for name in removed:
            gone[server, name] = before
        group = []
        for name in added:
            if (server, name) not in gone:
                continue
            old = gone.pop((server, name))
            if old and after:
                group.append((old, after, name))
            else:
                skipped += 1
        if group:
            groups.append(group)
    require(skipped == 170, f"Expected 170 incomparable returns, found {skipped}")
    return groups


def labels(root, files, groups):
    # Keep only category comparisons for the descriptor pairs that returned.
    wanted = defaultdict(set)
    for group in groups:
        for before, after, name in group:
            wanted[before].add(name)
            wanted[after].add(name)
    descriptors = {}
    for row in rows(root, files, "toolsets.jsonl.gz"):
        digest = row["digest"]
        if digest not in wanted:
            continue
        for tool in json.loads(row["toolsJson"]):
            key = digest, tool["name"]
            if key[1] in wanted[digest]:
                require(key not in descriptors, "Ambiguous tool in a referenced catalog")
                descriptors[key] = tool

    def classify(before, after, name):
        require((before, name) in descriptors and (after, name) in descriptors,
                "Missing descriptor in a referenced catalog")
        old, new = descriptors[before, name], descriptors[after, name]
        # Compare JSON structurally, preserving array order and missing vs null.
        def canonical(tool, field):
            return json.dumps(tool[field], sort_keys=True) if field in tool else None

        changed = {k for k in old.keys() | new.keys() if canonical(old, k) != canonical(new, k)}
        require(changed <= {k for k, _ in FIELDS}, "Unrecognized descriptor difference")
        return "+".join(label for k, label in FIELDS if k in changed) or "same"

    # Discard both timestamp order and name order before assigning fresh IDs.
    batches = [sorted(classify(*pair) for pair in group) for group in groups]
    return sorted(batches, key=lambda group: (len(group), group))


def render(root):
    raw = (root / "manifest.json").read_bytes()
    require(hashlib.sha256(raw).hexdigest() == MANIFEST, "HISTOR manifest SHA-256 mismatch")
    files = json.loads(raw)["files"]
    batches = labels(root, files, comparable_groups(root, files))
    counts = Counter(item for batch in batches for item in batch)
    same_only = sum(set(batch) == {"same"} for batch in batches)
    any_same = sum("same" in batch for batch in batches)
    observed = (len(batches), sum(counts.values()), counts["same"], any_same, same_only,
                sum(n for item, n in counts.items() if "input" in item))
    require(observed == (81, 591, 456, 57, 46, 43), f"Unexpected HISTOR cohort {observed}")
    events = [{"id": n, "items": group} for n, group in enumerate(batches, 1)]
    lines = ",\n".join("    " + json.dumps(event) for event in events)
    source = json.dumps(SOURCE, indent=2).replace("\n", "\n  ")
    return ('{\n  "source": ' + source + ',\n  "events": [\n' + lines + '\n  ]\n}\n').encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path, help="Local HISTOR folder with manifest and three gzip files")
    parser.add_argument("--check", type=Path, help="Check a fixture byte for byte instead of printing it")
    args = parser.parse_args()
    try:
        fixture = render(args.inputs)
        if args.check:
            require(args.check.read_bytes() == fixture, "Fixture differs from the frozen source")
        else:
            import sys
            sys.stdout.buffer.write(fixture)
    except (OSError, ValueError, KeyError, EOFError) as error:
        parser.exit(1, f"HISTOR generation failed ({error})\n")


if __name__ == "__main__":
    main()
