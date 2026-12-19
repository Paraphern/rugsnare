> Response pilot. See [response checks](../experiments/response-contracts/README.md) for opt-in saved responses. Use only synthetic fixtures. Public report counts combine base examples and saved calls. The reviewer field identifies the running version.

# RugSnare for pull requests

**Public installation with read-only checks.** [Install RugSnare](https://github.com/apps/rugsnare/installations/new) with Only select repositories. Selecting all repositories disables discovery. We enumerate selected repositories and read the default branch snapshot to check consent. Automatic checks require a top-level boolean `"reviewPullRequests": true` in that snapshot. Remove this flag to pause checks. Removing app access stops discovery.

The hourly job checks up to 20 recently updated open PRs targeting the default branch, created since installation. Drafts, forks, archived repositories and modelcontextprotocol are excluded. The private operator log records counts and flagged repository IDs, PR numbers and commit IDs. Public installations receive no automatic comments. The [maintainer demo](https://github.com/Paraphern/rugsnare-review-example/pull/1#issuecomment-7733512798) is the only exception. It requires publishReviewComment on the default branch and updates one comment in place. Omit both publishReviewComment and commentPilot when copying the sample.

## Get the result without contacting us

**[Try the three-file public test](try-app/README.md)** for an installation walkthrough, a one-request break and a formatting-only recovery. The files opt into public summaries only. Use a disposable public repository.

1. Use a public non-fork test repository. If you want a public summary, copy [this synthetic snapshot](try-app/public-base.json) to `.rugsnare/review.json` on your default branch. The two top-level booleans reviewPullRequests and publishReviewSummary must both be true to share a public result. See [data practices](PRIVACY.md).
2. After installation, open a non-draft PR from the same repo. Rename the input field name to username in properties and required only. Leave the saved example unchanged.
3. After the hourly run, open `https://rugsnare-results.rugsnare.workers.dev/v1/OWNER/REPOSITORY/PR_NUMBER`. Replace the three placeholders. Match both commit IDs. Expect breaking and one broken example. Restore the original input while leaving a whitespace-only diff. Expect unchanged and zero broken examples after refresh. A 404 is not a pass.
4. Results are public and expire 24 hours after the last refresh. Do not include production data. Private repositories never publish summaries. Use the offline comparison below instead.

## Check a public report against the PR

This branch includes a standalone verifier for Node 22 or 24. No package install, GitHub token or app permissions are needed to read a public result. Use only a disposable public test PR with synthetic data. From this checkout run

```sh
node bot/verify-report.mjs https://github.com/Paraphern/rugsnare-review-example/pull/1
```

Replace the example URL with your own public PR URL. The verifier requests public PR metadata from GitHub. For an eligible PR it then reads the public summary from the RugSnare result service. It sends no comments or feedback. It compares both full commit IDs to the PR as observed at lookup time. Rerun after either branch moves.

| Exit | Meaning |
| --- | --- |
| 0 | Matching report, unchanged, at least one example tested, none broken |
| 1 | Breaking evidence, possibly a tool removal with zero broken examples |
| 2 | No usable verdict. Check opt-in, PR state, both commit IDs, report time, examples or API limits |
| 3 | Changes need review |

A 404 can mean a report is pending, unavailable or expired. Scheduled checks may be delayed. Reports expire after 24 hours. An unchanged verdict covers sampled snapshots only. It does not demonstrate live tool behavior, installation ownership or that a contributor saw the result.

If the unauthenticated API is rate-limited, save the JSON from step 3 above as `report.json`. Obtain both current commit IDs independently from the PR, never from that same report. Supply the full 40-character IDs in base then head order.

```sh
node bot/verify-report.mjs --offline report.json "$PUBLIC_PR_URL" "$BASE_SHA" "$HEAD_SHA"
```

Offline mode reads only the local file. It checks consistency against the supplied values and the local clock. It cannot authenticate a file, check whether a PR is still open, or detect changes since the supplied IDs were collected.

### Verification on 2026-12-16

Node 24.24.0 with the response pilot and rugsnare@1.7.2. The [maintainer PR](https://github.com/Paraphern/rugsnare-review-example/pull/1) and [public report](https://rugsnare-results.rugsnare.workers.dev/v1/Paraphern/rugsnare-review-example/1) are mutable. A saved report checked offline returned `unchanged | 0/1 broken | 2026-12-16T04:47:56.650Z`. Replacing the expected head ID with zeros returned exit 2. This was an owner demo. The one-URL request encountered GitHub's anonymous API limit and returned exit 2. The online success path was tested with mock HTTP responses.

To reproduce the automated tests run `cd bot && npm ci --ignore-scripts --no-audit && npm test`. The 24 tests include a synthetic rename and restoration through the review code and a local receipt worker with in-memory storage. [Voluntary feedback](https://github.com/Paraphern/rugsnare/issues/62) can be limited to the expected and observed exit codes. Share no tokens, private URLs or payloads.

## Preview before installation

Run with Node 22 or 24 in a disposable checkout. No GitHub token is needed. The first command inside bot installs the pinned dependency. The preview runs offline.

    git clone --depth 1 --branch pilot/comment-consent https://github.com/Paraphern/rugsnare.git
    cd rugsnare/bot
    npm ci --ignore-scripts --no-audit
    node preview.mjs

The built-in demo shows one rejected response and the clean recovery. For your own files use `node preview.mjs base.json candidate.json`. Exit codes are 0 for no tracked change, 1 for breaking evidence, 2 for incomplete evidence or invalid input, 3 for changes requiring review. The demo exits 0 after printing both examples.

## Request one comment pilot

First get a public JSON result. To signal interest, set `publishReviewComment` to true and add `"commentPilot":{"repository":"OWNER/REPOSITORY","pullRequest":123}` on the default branch with your exact public repository and PR number. Copying another repository's configuration does not opt you in. External signals are counted for preview only. [Send feedback or request a reviewed pilot](https://github.com/Paraphern/rugsnare/issues/new?title=Independent%20review%20pilot%20%E2%80%94%20compatibility%20results&body=Public%20PR%20URL%20(optional)%3A%0AMode%3A%20offline%20preview%20%2F%20installed%20JSON%20%2F%20request%20a%20comment%20pilot%0AExpected%20vs%20observed%20before%20and%20after%20restoring%20the%20sample%3A%0AUnchanged%20control%3A%0AFor%20a%20comment%20pilot%20only%3A%20confirm%20you%20maintain%20the%20selected%20repository%2C%20identify%20one%20public%20PR%20and%20link%20its%20AI%20contribution%20policy.%0ADo%20not%20paste%20arguments%2C%20responses%2C%20private%20URLs%20or%20credentials.). Check existing issues first. The operator checks owner consent and contribution rules separately. No scheduled third-party comments are enabled. Remove the flag to withdraw. The demo checks consent again immediately before writing.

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
3. Select only your intended test repository during installation. Keep your app credentials private. No token or workflow is required in the target repository.
4. In a separately arranged commenting pilot, check the report from rugsnare[bot] against the base and head commit IDs. Restore the contract and check that the same comment updates. An unchanged clean PR can be silent. Missing data, inaccessible forks and unsupported constraints may prevent a verdict. Silence is not approval.

## Access and removal

GitHub grants repository contents and metadata read access and pull requests read/write. Contents permission technically covers the entire selected repository. The worker requests open PR metadata, snapshot files and PR conversation comments. It posts or updates its report without approving, closing or merging. Reports can include tool names and commit IDs. Anyone who can read the PR can see them. The operator's private Actions logs may contain PR numbers, comment URLs, errors and run metadata. Existing comments and logs can persist after uninstall.

To stop access, remove the repository or uninstall RugSnare in GitHub's installed app settings. Ask the operator to remove the repository from the pilot list. Report sensitive issues privately to the maintainer.

## Operator checklist

Keep the signing key in a private operator-controlled runner. Never distribute it to installations. Rotate any shared key, verify the replacement in the sandbox, then revoke the old key before opening installation. Use a reviewed allowlist of exact repository names. Start in preview. Verify owner consent, project policies and the proposed report before enabling writes. Serialize external writes globally at least 13 minutes apart. Keep unapproved targets disabled. The sandbox event workflow handles only the sandbox. External writes require a separately approved operator dispatch.

## Capture from a trusted local stdio server

From bot/ after npm ci --ignore-scripts, run these commands with Node 22 or 24.

    node snapshot.js node fixture.js > before.json
    node snapshot.js node fixture.js rename > after.json
    node demo.js review.json after.json
    node demo.js review.json before.json
    npm test

The synthetic fixture implements discovery only. review.json adds the saved name argument to the baseline. For your own server replace node fixture.js with its trusted executable and arguments. Only PATH is inherited. The program initializes the server and collects tools/list pages without invoking a tool. It starts a local process with your operating system privileges. Never run untrusted code or run this in the signing job. Use a disposable environment without secrets.

Write to a temporary file first. On success inspect descriptions and schemas for sensitive information before committing. Keep existing examples and the reviewPullRequests setting when replacing tools in .rugsnare/review.json. A failed capture must not replace the baseline.

## Independent run report

Try the [public control run](https://github.com/Paraphern/rugsnare/actions/runs/49519845046) on your own machine using the capture commands above. On the synthetic rename we saw one rejected example, then zero after restoration. A disagreement, missing result or false positive is just as useful as a match.

[Report your own results on GitHub](https://github.com/Paraphern/rugsnare/issues/new?title=Independent%20run%20report%20%E2%80%94%20MCP%20contract%20review&body=RugSnare%20version%20and%20Node%20version%3A%0ATested%20with%3A%20offline%20example%20%2F%20own%20sanitized%20snapshots%20%2F%20installed%20app%0ACommand%20or%20workflow%20URL%20(public%20only)%3A%0AExpected%20vs%20observed%20before%20and%20after%20the%20change%3A%0AUnchanged%20control%20result%3A%0ADid%20the%20PR%20author%20see%20a%20result%3F%20yes%20%2F%20no%20%2F%20not%20tested%0AOptional%20public%20reproduction%20link%3A%0A%0ADo%20not%20include%20credentials%2C%20private%20URLs%2C%20production%20data%20or%20raw%20tool%20arguments.). Please search existing issues first. Report aggregate counts only. Do not share production data. An offline run is not evidence that the installed app delivered a review.
