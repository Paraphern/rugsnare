# RugSnare PR reviewer

Experimental single-repository GitHub App worker. Reports MCP snapshot changes in a PR conversation. No model, public endpoint or webhook required. [Pilot onboarding](PILOT.md) covers the hosted trial and offline evaluation. Public installation is open for read-only discovery. Automatic comments are limited to our sandbox.

## Try locally

From the bot directory with Node 22 or 24:

    npm ci --ignore-scripts
    npm test
    npm run demo
    node demo.js review.json review.json

[Example output](DEMO.md) shows a required argument changing from name to username and then reverting. The eight tests include mocked GitHub calls. A separate private GitHub Actions trial verified the installed app on a real PR with synthetic data. Changing the required argument produced one breaking example. Restoring it cleared the warning in the same comment. Repeating each review produced no duplicate.

## Opt in

Commit a complete, sanitized tools/list result at .rugsnare/review.json on the target base branch. See [review.json](review.json) for the optional examples array. Only base examples count. Supply either arguments or response per example. Use synthetic data. Update the inventory on the PR branch when contracts change. A trusted snapshot generator must do this separately. Source-only changes without updated inventories are invisible.

The reviewer compares names, descriptions, input and output schemas. Removed tools, newly rejected requests and newly allowed outputs outside the prior schema get breaking evidence. Other changes need review. Unsupported constraints can be inconclusive. No approval or merge blocking. No execution of PR code, live tools or model inference. Reports include tool names but omit argument and response values. Limits per file are 256 KiB, 1000 tools and 500 examples. No pagination cursor. Names use ASCII letters, digits, dot, underscore and hyphen.

## Private pilot

Register a private GitHub App without webhooks. Grant Contents read and Pull requests read/write. Install on one test repository only. Mount the private key read-only outside the checkout using your secret manager. Run a trusted, fixed copy of this worker in an isolated resource-limited job. Never check out a PR into that job.

    export APP_ID=12345 APP_SLUG=your-app-slug REPO=owner/test-repository
    export APP_KEY_FILE=/run/secrets/github-app.pem
    npm start

Default is preview. Inspect the output first. Set PUBLISH=yes only to opt in to posting. A run skips drafts, ignores unconfigured bases, rechecks revisions before writing and updates one bot-owned comment. An unchanged clean PR with no existing report stays quiet. A missing candidate on a configured PR produces an inconclusive report. A missing base or inaccessible base returning 404 skips the PR. A 404 on a fork head may mean missing access. Inspect logs and commit IDs before relying on any report.

Use a single serialized scheduler, with at least 13 minutes between completed runs and the next start. Each invocation writes at most once. Do not overlap workers. A polling run can miss intermediate pushes. Test with a change, a repeat run and a revert before broader installation. To stop, disable the job and uninstall the app.
