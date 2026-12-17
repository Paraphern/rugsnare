#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp corpus/01-rugpull-flights/{ci-mcp.json,server-v1-benign.js} "$tmp/"
cat > "$tmp/probe.cjs" <<'JS'
if (['GITHUB_CONTEXT','GITHUB_TOKEN','GH_TOKEN'].some(key => key in process.env)) process.exit(91);
require('fs').writeFileSync('child-ok', 'yes');
require('./server-v1-benign.js');
JS
sed -i 's/server-v1-benign.js/probe.cjs/' "$tmp/ci-mcp.json"
root=$PWD
(cd "$tmp" && unset GITHUB_TOKEN GH_TOKEN GITHUB_CONTEXT && node "$root/product/src/cli.js" scan --config ci-mcp.json)
rm "$tmp/child-ok"
GITHUB_CONTEXT='{}' GITHUB_TOKEN=dummy GH_TOKEN=dummy PR_NUMBER=0 \
  RUGSNARE_SRC="$root/product/src" RUGSNARE_CWD="$tmp" RUGSNARE_CONFIG=ci-mcp.json \
  node action/pr-diff/pr-comment.mjs
test -f "$tmp/child-ok"
