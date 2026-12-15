# RugSnare for pull requests

**Private pilot.** Evaluate offline today. Hosted review is limited to repositories explicitly approved by both the repository owner and operator. Installing the app alone does not start reviews. No Marketplace listing is required.

## Try it before granting access

Use Node 22 or 24 in a disposable checkout of this branch. From the repository root run

    cd bot
    npm ci --ignore-scripts
    npm test
    npm run demo

The [synthetic example](review.json) uses greet with a caller that supplies name. RugSnare 1.7.2 reports one breaking example when username becomes required, then zero when the old contract returns. [Sample output](DEMO.md).

For your own comparison, provide two complete JSON snapshots and run

    node demo.js /path/to/before.json /path/to/after.json

## Preparing a repository

1. Save a sanitized, complete tools/list result as `.rugsnare/review.json` on the base branch. Combine all pages and remove nextCursor. Include representative synthetic examples in the base file. Never include credentials, customer records or production traces.
2. Update the same file on a test PR. The app does not generate snapshots, run PR code, call servers or infer changes from source. Stale snapshots can hide real changes.
3. When onboarding opens, install [RugSnare](https://github.com/apps/rugsnare) on **only the intended repository**. Confirm the repository name with the operator and agree on a test PR. No app key, personal token or workflow in your repository is needed.
4. Check the report from rugsnare[bot] against the base and head commit IDs. Restore the contract and check that the same comment updates. An unchanged clean PR can be silent. Missing data, inaccessible forks and unsupported constraints may prevent a verdict. Silence is not approval.

## Access and removal

GitHub grants repository contents and metadata read access and pull requests read/write. Contents permission technically covers the entire selected repository. The worker requests open PR metadata, snapshot files and PR conversation comments. It posts or updates its report without approving, closing or merging. Reports can include tool names and commit IDs. Anyone who can read the PR can see them. The operator's private Actions logs may contain PR numbers, comment URLs, errors and run metadata. Existing comments and logs can persist after uninstall.

To stop access, remove the repository or uninstall RugSnare in GitHub's installed app settings. Ask the operator to remove the repository from the pilot list. Report sensitive issues privately to the maintainer.

## Operator checklist

Keep the signing key in a private operator-controlled runner. Never distribute it to installations. Rotate any shared key, verify the replacement in the sandbox, then revoke the old key before opening installation. Use a reviewed allowlist of exact repository names. Start in preview. Verify owner consent, project policies and the proposed report before enabling writes. Serialize external writes globally at least 13 minutes apart. Keep unapproved targets disabled. The sandbox event workflow handles only the sandbox. External repositories require a separate operator dispatch.
