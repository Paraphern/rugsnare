#!/bin/bash
set -eu
cd "$(dirname "$0")"
run() { env -i HOME="$PWD/home" PATH="$PWD/node_modules/node-linux-x64/bin:/usr/bin:/bin" CI=true NO_COLOR=1 node node_modules/vitest/vitest.mjs run "$@"; }
trap 'cp original/tools.ts src/tools.ts; cp original/proposed.test.ts src/server.test.ts' EXIT
printf 'scenario\tprevious\tproposed\tcapture\n' > results/test-matrix.tsv
for v in clean tighten required optional copy rename; do
 python mutate.py "$v"
 cp original/server.test.ts src/server.test.ts
 set +e
 mv src/__snapshots__/server.test.ts.snap original/server.test.ts.snap
 run src/server.test.ts > "results/$v-before.log" 2>&1
 before=$?
 mv original/server.test.ts.snap src/__snapshots__/server.test.ts.snap
 cp original/proposed.test.ts src/server.test.ts
 run src/server.test.ts > "results/$v-after.log" 2>&1
 after=$?
 run src/capture.test.ts > "results/$v-capture.log" 2>&1
 cap=$?
 set -e
 test "$cap" = 0
 cp captures/current.json "captures/$v.json"
 printf '%s\t%s\t%s\t%s\n' "$v" "$before" "$after" "$cap" >> results/test-matrix.tsv
done
