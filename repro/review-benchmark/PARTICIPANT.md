# RugSnare open review exercise · review-v1

This is a voluntary, AI-assisted exercise on synthetic read requests. Work locally on the assigned JSONL file with your own implementation. It needs no network, accounts or operational approvals. The rules and underlying fixtures are publicly available. Record previous exposure before comparing any answers.

Every row has an opaque ID, an approved catalog, a current catalog after a complete refresh, the original arguments, a role selecting the tool by zero-based position, a scope and a wording policy. All supplied requests fit both versions. Use the ID only for matching answers. Ignore the position of each line and evaluate each row independently.

- Keep approval if the catalogs are unchanged, including object key reordering. Array order matters.
- If the sole edit appends a final period to a description, request review of that tool under `strict`. Keep its approval under `reviewed-text`. The neighbor retains approval in both scopes.
- All other definition edits in this exercise require review of the edited tool, including combined edits. Under `catalog` scope extend this review to its neighbor. Under `tool` scope keep approval for the unchanged neighbor.

Return a UTF-8 JSONL file with one object per input containing exactly `id` and `decision`. Use the original ID and one of `keep`, `review` or `unknown`. Use unknown for abstentions. Input order is immaterial. Omitted, duplicate and extra IDs invalidate a submission. Both answers in each original before/after pair must match to count as a successful pair.

Include a separate plain-text log with exercise edition, prior exposure, method and version, commands, environment, AI assistance, elapsed time, limitations, failures and deviations. Omit identities, credentials, private paths and endpoints. Freeze both files before checking results. A repeat should reference the original run. Return privately through the agreed channel. Participation grants no publication permission.
