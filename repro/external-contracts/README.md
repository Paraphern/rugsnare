# Reproduce an external MCP contract check

With Node.js 24, Python 3 and curl, run from a clone of this branch:

```sh
node repro/external-contracts/contracts.mjs codemode
```

Replace `codemode` with `servicex`, `amadeus`, `lightdash`, or `all`. Each check prints its source commit IDs, observations and controls. The only external requests fetch pinned public source files. No API keys or MCP service accounts are needed.

| Case | What runs |
| --- | --- |
| codemode | Both revisions of McpHub describe the same loopback HTTP MCP tool. RugSnare checks four inputs against the schemas visible to the client. |
| servicex | RugSnare checks four limit values against a projection of the declared integer parameter on three Python tools. This does not call ServiceX. |
| amadeus | The prefix generator and ID constructor extracted from VS Code 1.148.0 run on 46 synthetic names and two long server keys. Tests distinguish tool ordering, adding a tool and server registration order. Workbench IDs and model-facing aliases can differ. |
| lightdash | RugSnare compares the committed catalog files across the two PR revisions. Live feature flags and handler behavior are outside the catalog. |

To reproduce with GitHub Actions on your own fork, enable Actions and push these files to the branch `pilot/public-contract-checks` (or use **Run workflow** after the workflow is on your default branch). The four jobs run independently. A green check means the assertions about the observed changes held.
