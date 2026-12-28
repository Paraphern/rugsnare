# RugSnare canary replay wrapper

Replay a local corpus against a reviewed MCP server in a disposable environment. Calls can have side effects. Keep private recordings and credentials out of the repository.

```yaml
- uses: Paraphern/rugsnare/wrappers/canary@v1.10.1
  with:
    server-name: my-server
    rugsnare-ref: v1.10.1
    command: node server.js
```

Check out the project first with `persist-credentials: false`. Provide the recorded corpus for the named server in the working directory. Both the inner action and its default CLI pin use v1.10.1. See the [CLI guide](https://github.com/Paraphern/rugsnare/blob/v1.10.1/product/README.md).
