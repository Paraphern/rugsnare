# Try a pull request review with one saved call

The [RugSnare](https://github.com/Paraphern/rugsnare) GitHub App can show whether a proposed input rename breaks an existing call. These three files use a synthetic greeting. No MCP server, workflow, token or terminal is needed for the hosted test.

**Before you opt in**, read the [permissions and data handling](../PRIVACY.md). Use one disposable public repository that you own, with no secrets and no production data. The App has read access to repository contents and read/write access to pull requests. The two flags in the files below request scheduled checks and a public JSON result. The result includes repository, PR number, commit IDs, time, reviewer, status and counts. Results expire 24 hours after the last refresh. There are no automatic PR comments for participants. If you prefer to keep everything local, skip installation and use the offline steps below.

## Try it in GitHub

1. Create a public test repository with a README. Use an ordinary repository, not a fork. On its default branch, create `.rugsnare/review.json` with the full contents of [public-base.json](public-base.json). Commit only if you want the public result.
2. [Install the App](https://github.com/apps/rugsnare/installations/new) with **Only select repositories** and choose just the test repository. An all-repositories installation is skipped.
3. **After installation**, replace the contents of the same file with [renamed.json](renamed.json) on a new branch in this repository. Open a non-draft PR targeting the default branch. The tool now requires `username` while the saved example still sends `name`.
4. After the scheduled check, look up your result as described below. Save the outcome and head commit ID before changing anything else.
5. On that same PR branch replace the file with [restored.json](restored.json). It keeps a formatting difference so the PR still has a diff. Wait for the next check and confirm that the report is for the new head.

| Stage | Status | Broken / tested |
| --- | --- | --- |
| Renamed input | `breaking` | 1 / 1 |
| Restored input, formatting only | `unchanged` | 0 / 1 |

### Read the public result

Open `https://rugsnare-results.rugsnare.workers.dev/v1/OWNER/REPOSITORY/PR_NUMBER` with your own values. For example, the [maintainer PR](https://github.com/Paraphern/rugsnare-review-example/pull/1) has a [public report](https://rugsnare-results.rugsnare.workers.dev/v1/Paraphern/rugsnare-review-example/1). Compare **both** full commit IDs to GitHub and check the report time. A stale report, a missing result or a 404 gives no verdict. Checks are scheduled hourly and may be delayed. Confirm that the default branch contains both flags and the PR was created after installation. Only the 20 most recently updated eligible PR candidates are considered.

With Node 22 or 24, you can also paste your public PR URL into the [verifier](../verify-report.mjs) from this branch. It reads the public PR and report without using a GitHub token.

```sh
node bot/verify-report.mjs "https://github.com/OWNER/REPOSITORY/pull/PR_NUMBER"
```

Expect exit 1 on the rename and 0 after recovery. Exit 2 means incomplete evidence and 3 means review is needed. A successful comparison covers this saved example only.

To stop, remove the repository from the installation or uninstall the App. Remove the test files and close the test PR. A public result can remain available until expiry.

## Offline alternative

From the repository root of this branch with Node 22 or 24, run the following separately. The install step gets the locked dependency. The two preview commands run locally. Neither grants App access nor publishes results.

```sh
cd bot
npm ci --ignore-scripts --no-audit
node preview.mjs try-app/public-base.json try-app/renamed.json
# Expected exit 1. Run the next command even after that expected failure.
node preview.mjs try-app/public-base.json try-app/restored.json
# Expected exit 0.
```

## Optional feedback

If you want to participate, reply once in [the pilot thread](https://github.com/Paraphern/rugsnare/issues/62) with your consent and track. An existing volunteer can add the outcome to their reply. Please state whether you installed the App, whether you could see both matching reports, and the two counts or where you got stuck. Share only aggregate results. No credentials, private URLs, arguments or customer data. A local preview and a hosted result count separately.

Prepared with OpenAI Codex for Paraphern. The examples use synthetic data.
