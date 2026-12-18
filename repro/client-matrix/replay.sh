#!/usr/bin/env bash
# Run only from a new, disposable directory containing the pinned npm clients.
set -euo pipefail
lab=$(cd "$(dirname "$0")" && pwd)
claude="$PWD/node_modules/@anthropic-ai/claude-code-linux-x64/claude"
copilot="$PWD/node_modules/.bin/copilot"
codex="$PWD/node_modules/.bin/codex"
for binary in "$claude" "$copilot" "$codex"; do
  test -x "$binary" || { echo "Missing $binary" >&2; exit 1; }
done
python3 -c 'import pexpect'
mkdir results
python3 "$lab/claude.py" --binary "$claude" --jobs 3 > results/claude.jsonl
python3 "$lab/codex.py" --codex "$codex" --output results/codex.jsonl --workers 2
python3 "$lab/copilot.py" --copilot "$copilot" --method standing-name --jobs 2 > results/copilot.jsonl
python3 "$lab/copilot.py" --copilot "$copilot" --method interactive --jobs 3 >> results/copilot.jsonl
python3 "$lab/copilot.py" --copilot "$copilot" --method once --case control --case revoke --route proxy --jobs 3 >> results/copilot.jsonl
python3 "$lab/check.py" --dir results > results/summary.csv
python3 "$lab/check.py" --dir results --jsonl > results/observations.jsonl
