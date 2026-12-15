# RugSnare GitHub App data practices

Effective 15 December 2026. Paraphern operates the RugSnare GitHub App. For questions, access, correction or deletion requests, contact releases@rugsnare.com. Identify your installation or public repository without sending keys, confidential snapshots or client data.

## Access and purpose

GitHub provides the app with installation and account identifiers and authorized repository metadata. Contents read permission technically covers all files in selected repositories. Pull requests read/write permits PR comments and other PR operations. Select only repositories intended for the integration. The app does not use this access to merge, approve, or execute PR code.

Scheduled discovery enumerates selected repositories and reads .rugsnare/review.json on their default branches to determine eligibility. All-repository installations are skipped by discovery. With reviewPullRequests set to true, it reads open PR metadata, base and candidate snapshots and compares tool names, descriptions, input/output schemas and synthetic caller examples. The operator receives aggregate counts and flagged repository IDs, PR numbers and commit hashes. Discovery uses read-only tokens. It does not publish findings. Separately authorized comment reviews read PR comments to avoid duplicate reports. Comments may show tool names, classifications, counts and commit IDs to anyone who can read the PR.

## Processing, storage and control

GitHub hosts the application integration, repository data, Actions runners and logs. Review code runs on GitHub Actions. npm supplies software packages during setup. Snapshots are not sent to npm, an AI model or a live MCP endpoint by the reviewer. The hosted comparison processes snapshots in runner memory. Do not include production data or secrets. We do not sell review data or use it for advertising.

The review worker does not maintain a separate snapshot database. Runner logs may include identifiers and errors and persist under the operator repository's GitHub Actions retention settings. Repository files, Git history, comments and voluntarily submitted reports remain on GitHub until removed under the applicable repository and GitHub policies. Public reports are public. Use the contact address above for sensitive matters.

Remove the reviewPullRequests flag to pause comparisons. Remove the repository from the installation or uninstall to stop new access. Uninstallation does not erase existing GitHub records. Repository owners control their own copies. Contact the operator about removal of operator-controlled records. This notice covers the hosted GitHub App, not independent local CLI use.

## Marketplace events

When connected, the separate Marketplace webhook uses Cloudflare Workers to process GitHub plan events, including account and plan data in the request. The handler verifies signed payloads in memory, logs only the event category or ping, and does not store raw payloads or use them to change repository permissions. Cloudflare processes network metadata and retains operational records under its service settings. This endpoint receives no tool snapshots from the reviewer.
