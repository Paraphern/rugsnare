# Joining SkillSpector Registry reports with observed MCP tool changes

Independent RugSnare experiment, 2026-12-13. No NVIDIA endorsement or upstream integration. A single synthetic local stdio server is mapped manually to a synthetic registry record. No listed package is installed or contacted.

## Offline example

From this directory, with Python 3.12 and no third-party dependencies:

```sh
python3 join.py example-report.json example-diff.json io.github.example/demo 1.0.0 demo
python3 test_join.py
```

The example shows one unchanged registry identity and one DRIFT verdict. Only counts, registry change categories and operator-supplied identity labels are returned. The adapter does not execute servers, call a model, change findings or assign risk. Use trusted local files. The mapping does not prove which artifact produced an observation. Neither freshness nor authenticity is verified. This narrow prototype handles one identity and one nonempty tool report, rejects ambiguous mappings and unsupported statuses, and does not implement full upstream schema validation. Missing evidence should stay unknown.

## Reproduce the comparison

Use a fresh disposable copy of this directory on Linux. Tested with Python 3.12.16 and Node 24.24.0. Installation needs package registry access. The harness executes only the included synthetic MCP fixture as its target, with no tool calls. The local Registry report comparison uses SkillSpector 2.13.8. No SkillSpector code changes.

```sh
python3 -m venv .venv
. .venv/bin/activate
pip install skillspector==2.13.8
npm install --ignore-scripts --no-audit --no-fund rugsnare@1.7.2
export PATH="$PWD/node_modules/.bin:$PATH"
python3 run.py
git diff -- results.json
```

run.py pins the baseline with rugsnare scan, then executes rugsnare diff --json and skillspector scan --mcp-registry --mcp-registry-compare for each row. Results are in results.json. The two example files come from row 5. Capture times may vary.

## Observations

Nine tool-only cases, two registry-only cases, one joint change and three unchanged controls. This measures different evidence sources, not comparative detection accuracy. Row 5 changes the unit wording from rubles to kopecks. RugSnare reports COSMETIC prose drift. That label does not establish semantic safety. Row 15 repeats the same metadata as a limit control. No behavior change was simulated or detected. Row 8 is a removal and an addition, with no inferred equivalence.

Case | Registry | Tool verdict counts
--- | --- | ---
1. same | unchanged | 1 UNCHANGED
2. key order | unchanged | 1 UNCHANGED
3. registry description only | changed | 1 UNCHANGED
4. registry package version only | changed | 1 UNCHANGED
5. unit wording | unchanged | 1 DRIFT
6. new tool | unchanged | 1 UNCHANGED, 1 NEW
7. removed tool | unchanged | 1 REMOVED
8. rename | unchanged | 1 NEW, 1 REMOVED
9. required id | unchanged | 1 DRIFT
10. new optional field | unchanged | 1 DRIFT
11. id type | unchanged | 1 DRIFT
12. output schema | unchanged | 1 DRIFT
13. read only hint | unchanged | 1 DRIFT
14. both descriptions | changed | 1 DRIFT
15. same metadata (behavior unknown) | unchanged | 1 UNCHANGED
