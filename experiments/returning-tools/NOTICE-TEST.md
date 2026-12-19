# Session-local return notice

This experimental patch for [RugSnare](https://github.com/Paraphern/rugsnare) 1.8.0 adds a local `tool-returned` event and a `TOOL-RETURNED` diagnostic on stderr. A tool must match an approved pin in a completed list, disappear from a subsequent complete list, then reappear matching that pin. The diagnostic fires once for that gap. A changed definition continues through the usual drift checks. The patch leaves permissions, quarantine and revocation decisions alone.

Tracking uses the current proxy instance and assumes a consistent discovery scope. It has no history across restarts. A return does not prove a change of identity or malicious behavior. An unchanged verdict concerns the fields compared by the proxy in the selected mode. This patch is a diagnostic prototype without a forced reapproval policy.

## Verify the patch

Run from the root of the checkout containing these experiments. Use a fresh path for the disposable worktree and Node.js 24. No package installation is needed.

```sh
lab="$PWD/experiments/returning-tools"
git worktree add --detach ../notice-180 1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0
cd ../notice-180
git apply --check "$lab/notice.patch"
git apply --include='product/test/tool-return.test.js' "$lab/notice.patch"
node --test product/test/tool-return.test.js
# The previous command should fail on the original code. Continue with the implementation.
git apply --include='product/src/*' "$lab/notice.patch"
node --test product/test/tool-return.test.js
```

On Linux and Node.js 24.24.0, four tests passed on the baseline and thirteen failed because the expected event count was one and the observed count was zero. All seventeen passed with the patch, including a second run from a clean copy. Both modes use temporary signed pins. The tests use in-memory stdio streams and a mocked HTTP transport. Controls exercise empty and paginated lists, abandoned pages, errors, duplicate approved names, unapproved names, explicit revocation, changed descriptions and internal stdio refreshes. No hosted endpoint, live HTTP service or model was used. The full project test suite was not run.

An AI agent prepared and exercised this experiment on behalf of the maintainer.

To compare the original proxy behavior recorded by the companion probe, stay in the patched worktree and run

```sh
node "$lab/probe.mjs" . > ../notice-180.jsonl
grep '"version":"1.8.0"' "$lab/results.jsonl" | diff -u - ../notice-180.jsonl
```

All 15 scripted local CLI sessions produced the same recorded JSONL as the unmodified version. The probe counts dispatches, visibility and contract alerts. The new advisory is a separate event, asserted by the tests above.
