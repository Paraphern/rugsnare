# Follow-up · bounded string checks

[Initial report](README.md) · [Expanded results](expanded.json)

The same 2,516 generated requests now yield 1,753 accepted, 532 rejected and 231 missing names. All 23 unresolved cases were resolved. Heroku accepted 2 object key checks, Iterable accepted 1 and rejected 2 identifiers, Currents rejected 18 malformed UUIDs. No previous definite outcome changed. Detection concerns archived input contracts only.

The generator also gained 30 examples. The expanded sample covers 311 of 318 base tools. Python jsonschema 4.26.0 agreed on all 2,313 same-name results (1,764 accepted and 549 rejected), with 233 missing names verified separately. No estimates of real traffic or general accuracy are implied. Empty strings account for 427 rejections in Currents alone.

Only fully anchored ASCII literals, simple positive character classes and bounded repeats with at most one variable-width token are covered. Unsupported patterns remain unknown. Object propertyNames applies to keys independently of property values. No external schema resolution.

Reproduce from the repository root with Node 24 and Python jsonschema 4.26.0. Use a full clone including the parent commit.

    tmp=$(mktemp -d)
    git archive 5474327a96a590e25b6edb06edba66b6fac12b49 product/src product/package.json audits/drift-watch/pins experiments/compatibility-20 | tar -x -C "$tmp"
    (cd "$tmp/experiments/compatibility-20" && node bench.mjs > "$tmp/original")
    cd experiments/compatibility-20
    node bench.mjs > "$tmp/current"
    python replay.py "$tmp/original" "$tmp/current"
    python verify.py < "$tmp/current" > "$tmp/results"
    diff -u expanded.json "$tmp/results"
