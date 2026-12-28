# RugSnare PR diff wrapper

Use this wrapper from the main repository to check stdio MCP tools, prompts and resources. Both the inner action and its default CLI pin use v1.10.1.

```yaml
- uses: Paraphern/rugsnare/wrappers/pr-diff@v1.10.1
  with:
    config: .mcp.json
    rugsnare-ref: v1.10.1
```

Check out the project first with `persist-credentials: false`. Use a reviewed configuration and trusted commands. Discovery starts the configured servers. Run on a pull request with read access to contents and write access to pull requests if you want comments. Keep untrusted code out of privileged jobs.

Review the original definitions before creating the baseline. Check the [migration guide](https://github.com/Paraphern/rugsnare/blob/v1.10.1/product/MIGRATION.md) before upgrading. A policy mismatch stops the comparison.
