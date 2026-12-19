# DelveMoar #600: in-memory MCP contract snapshot prototype

Status: AI-assisted technical experiment and proposed test patch, not an
upstream PR or a release-candidate pin. Original request:
[issue #600](https://github.com/iangoodnight/delve-moar/issues/600).
Source: [dev commit 5ba9df65a5e28258c031ab58936a9fab11139b7a](https://github.com/iangoodnight/delve-moar/tree/5ba9df65a5e28258c031ab58936a9fab11139b7a).
The upstream source and its schema descriptions are under the upstream MIT
license (see LICENSE.upstream). The test patch is intended as a contribution
under the same license.

## Finding

The original createServer test asserts only that construction succeeds. The
new test connects a real MCP SDK Client via InMemoryTransport, reads the actual
six tools, sorts by name and commits a snapshot of names and input schemas.
Top-level titles and descriptions are deliberately excluded as requested by
the issue. Input-schema descriptions are retained. The capture asserts there
is no undiscovered next page and no fetch. No tool handlers or public API
endpoints are invoked in this capture or the mutation experiment.

[RugSnare](https://github.com/Paraphern/rugsnare) 1.8.0 impact on the captured
tools/list results independently distinguishes existing-request incompatibility
evidence from snapshot inequality. These are deliberately injected source
mutations, **not defects in the current production server**.

| Source variant | Original server test | Proposed snapshot test | Impact exit | Broken of 6 saved requests |
|---|---|---|---:|---:|
| Unchanged | pass | pass | 0 | 0 |
| Shared maximum 100 to 99 | pass | fail | 1 | 3 |
| Make monster query required | pass | fail | 1 | 2 |
| Add optional terrain input | pass | fail | 0 | 0 |
| Change tool-level title/description | pass | pass | 0 | 0 |
| Rename get_monster | pass | fail | 1 | 1 |

A plain snapshot detects changes but does not classify additive vs breaking.
Keep the candidate snapshot review gate; use the six request examples as
additional evidence, not proof of complete compatibility. The optional
addition must be explicitly reviewed and the snapshot updated if accepted.
An automated snapshot update would defeat the regression test.

## Reproduce the exact test and controls

Use a disposable checkout of the source commit above and no credentials. From
the root of that checkout, apply the test patch:

```bash
git apply --check /path/to/this/snapshot.patch
git apply /path/to/this/snapshot.patch
pnpm --filter @delve-moar/mcp... install --frozen-lockfile --ignore-scripts
pnpm --filter @delve-moar/mcp test
```

The measured experiment used the following isolated subset instead of a full
monorepo install: exact upstream source blobs, Node 26.15.1, MCP SDK 1.32.2,
Zod 4.6.7, Vitest 5.1.2, Sentry 11.27.0, Express 5.3.0, and the same direct lint
and TypeScript dependencies as upstream. npm resolved transitive dependencies;
this is not a claim that the full pnpm lockfile was reproduced.

To repeat the measured snapshot and impact controls, use a fresh temporary
directory as shown below. UPSTREAM must point to a clone of the upstream commit
and PROOF to this directory of experiment files. The original source is read
from the immutable commit, not the working tree.

```bash
commit=5ba9df65a5e28258c031ab58936a9fab11139b7a
work=$(mktemp -d)
mkdir -p "$work"/{src,original,home,captures,results}
for f in api.ts monitoring.ts server.ts tools.ts server.test.ts; do
  git -C "$UPSTREAM" show "$commit:apps/mcp/src/$f" > "$work/src/$f"
done
cp "$work"/src/{tools.ts,server.test.ts} "$work/original/"
# Apply the tested patch with original repository paths in a temp directory.
mkdir -p "$work/apps/mcp"
mv "$work/src" "$work/apps/mcp/src"
(cd "$work"; git apply "$PROOF/snapshot.patch")
mv "$work/apps/mcp/src" "$work/src"
cp "$work/src/server.test.ts" "$work/original/proposed.test.ts"
cp "$PROOF"/{capture.test.ts,mutate.py,run.sh,examples.json} "$work/"
mv "$work/capture.test.ts" "$work/src/"
cd "$work"
printf '%s\n' '{"private":true,"type":"module"}' > package.json
npm install --ignore-scripts --no-audit --fund=false --save-exact \
  @modelcontextprotocol/sdk@1.32.2 zod@4.6.7 vitest@5.1.2 \
  @sentry/node@11.27.0 node-linux-x64@26.15.1 rugsnare@1.8.0
bash run.sh
cp captures/clean.json captures/baseline.json
for variant in clean tighten required optional copy rename; do
  env -i HOME="$PWD/home" PATH="$PWD/node_modules/node-linux-x64/bin:/usr/bin:/bin" \
    node node_modules/rugsnare/src/cli.js impact \
    captures/baseline.json "captures/$variant.json" examples.json
  echo "$variant exit=$?"
done
```

The runner restores source after each run and does not update snapshots after
the baseline is created; all mutations are applied to disposable copies. The
Linux x64 Node binary package is used here. On other platforms choose the
matching Node 26 binary. Exact observed exit codes and individual examples are
in evidence.json. This includes the actual saved tools/list responses.

## Project checks and remaining scope

- Original project MCP tests plus the proposed snapshot: 5 test files, 30 tests
  passed (including the existing loopback HTTP and in-memory Sentry tests).
- TypeScript noEmit and build, the actual MCP ESLint config on all 12 upstream
  TypeScript sources/tests plus the change, and Prettier on the edited test
  passed. The snapshot is generated by Vitest (Prettier does not parse .snap
  files). No whole-repository task lint/task test or production smoke was run.
- The full issue is a multi-part release-soak plan. The CLI has been removed
  ([#621](https://github.com/iangoodnight/delve-moar/pull/621)); OpenAPI has
  moved to 3.1 ([#585](https://github.com/iangoodnight/delve-moar/pull/585)).
  The patch is only the snapshot component; it neither closes #600 nor pins the
  future release candidate. Confirm the narrower issue/PR scope with the
  maintainer, given CONTRIBUTING's one-issue/one-PR convention.
- No upstream runtime changes, private installation data, production calls, or
  user consent to a pilot are implied.
