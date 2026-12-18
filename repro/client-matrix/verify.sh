#!/usr/bin/env bash
# Offline verification of the fixtures and the archived evidence. No CLI installation.
set -euo pipefail
cd "$(dirname "$0")/../.."
node --test repro/approval/*.test.mjs repro/access/*.test.mjs repro/client-matrix/*.test.mjs repro/target-binding/*.test.mjs
python3 repro/client-matrix/check.py | diff -u repro/client-matrix/summary.csv -
