# RugSnare PR check · pilot

Try the included fixture with Node 24 from the root of this branch. No app, npm install, secrets or server required.

    node --test experiments/first-check/test.mjs

The test creates a temporary local Git repository and checks a required field rename, a rollback, removal, invalid files and missing revisions. For a single intentionally failing demo run `node experiments/first-check/check.mjs` (exit 1).

## Use on GitHub

1. Put a complete tools/list result (the object with a tools array, without the JSON-RPC wrapper) at `.rugsnare/review.json` on your base branch. Use [the synthetic example](../../bot/review.json) for a trial. Never commit secrets, customer data or real request payloads.
2. Copy [workflow.yml](workflow.yml) to `.github/workflows/rugsnare.yml` on that branch. It pins the pilot by commit, needs only contents read, and assumes GitHub's default PR merge checkout on Ubuntu with Node 24. No extra tokens or comments.
3. In a new pull request change name to username in the example's properties and required array. Leave the saved request unchanged. Expect one breaking example in the job summary. Restore the original schema, retaining a whitespace diff to trigger the workflow again. Expect zero breaks.

The job only runs when the snapshot changes. It cannot detect code changes that were never captured. Keep this optional when using a paths filter. For local checks pass the two full Git commit IDs to check.mjs from the target repository using an absolute script path.

If the base omits examples, the action generates up to 16 synthetic inputs per tool, 500 total. Declared examples take precedence. No server is called. Output changes and other differences without breaking evidence can pass with a review note. Exit 1 indicates breaking evidence, 2 incomplete checks or invalid inputs. Snapshot size limit is 256 KiB. Passing samples cannot establish full compatibility. The summary contains affected tool names. This pilot uses a copy of the bot's offline review logic with local hash imports. Tested locally, pending hosted runner validation.
