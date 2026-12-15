# RugSnare PR check · pilot

Try the included fixture with Node 24 from the root of this branch. No app, npm install, secrets or server required.

    node --test experiments/first-check/test.mjs

The test creates a temporary local Git repository and checks a required field rename, a rollback, removal, invalid files and missing revisions. For a single intentionally failing demo run `node experiments/first-check/check.mjs` (exit 1).

## Generate a setup PR from an existing inventory

Use a trusted checkout of Paraphern/rugsnare at pilot/auto-setup and Node 24. From your target repository root, preview the workflow locally:

    node /path/to/rugsnare/experiments/first-check/setup.mjs

To create a branch and open a setup PR, run the following only after reviewing the preview:

    node /path/to/rugsnare/experiments/first-check/setup.mjs --open-pr

Requires an authenticated GitHub CLI with permission to push workflow files and open PRs. Uses your own account, with no change to the App permissions. The origin must be a non-fork GitHub repository you can push to. HEAD must match the remote default branch. The command never merges. If a remote step fails, inspect the setup branch before retrying.

[Supported paths](inventory.mjs) include tools.json, mcp-tools.json and tests/fixtures/tools.json. The detector requires exactly one tracked, complete, nonempty inventory at a supported path. It reads committed Git blobs only. Both plain tools/list results and JSON-RPC 2.0 responses work. No code extraction or remote server calls. Standard inventories use generated examples. Only .rugsnare/review.json can supply saved examples. The path chosen from the base stays fixed across the comparison. A deleted file is inconclusive.

The generated workflow reports in the Actions summary. It does not install a bot, post comments or alter any hosted app settings. The command is an opt-in alternative to manual setup. The PR creation flow via gh has not been exercised on an external repository.

## Manual setup

1. Put a complete tools/list result (the object with a tools array, without the JSON-RPC wrapper) at `.rugsnare/review.json` on your base branch. Use [the synthetic example](../../bot/review.json) for a trial. Never commit secrets, customer data or real request payloads.
2. Copy [workflow.yml](workflow.yml) to `.github/workflows/rugsnare.yml` on that branch. It pins the pilot by commit, needs only contents read, and assumes GitHub's default PR merge checkout on Ubuntu with Node 24. No extra tokens or comments.
3. In a new pull request change name to username in the example's properties and required array. Leave the saved request unchanged. Expect one breaking example in the job summary. Restore the original schema, retaining a whitespace diff to trigger the workflow again. Expect zero breaks.

The job only runs when the snapshot changes. It cannot detect code changes that were never captured. Keep this optional when using a paths filter. For local checks pass the two full Git commit IDs to check.mjs from the target repository using an absolute script path.

If the base omits examples, the action generates up to 16 synthetic inputs per tool, 500 total. Declared examples take precedence. No server is called. Output changes and other differences without breaking evidence can pass with a review note. Exit 1 indicates breaking evidence, 2 incomplete checks or invalid inputs. Snapshot size limit is 256 KiB. Passing samples cannot establish full compatibility. The summary contains affected tool names. This pilot uses a copy of the bot's offline review logic with local hash imports. Hosted checks: [required rename](https://github.com/Paraphern/rugsnare/pull/60) and [formatting control](https://github.com/Paraphern/rugsnare/pull/61).
