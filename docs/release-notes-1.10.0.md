## Review one tool at a time

RugSnare 1.10.0 includes the work from the 1.9 candidates. Use `change forecast` to see which approvals a change affects, inspect the exact definition, then accept or decline one tool. Review shared instructions separately. The proxy still reports changes by default. In enforce mode, quarantine normally applies to the affected tool.

- Replay signed decisions and compare saved observations over time. An optional checkpoint keeps a returning tool on hold across restarts.
- Inspect argument and result compatibility, description changes, quoted prices and metadata. Optional task checks review the result of an operation that may already have taken effect.
- Compare complete archived catalogs, including empty listings and repeated names. Exact variants can match even when a name remains ambiguous. Offline reports never grant call permissions.
- Keep the negotiated MCP protocol version across requests and handle checkpoint contention on Windows.

## Upgrade from 1.8.0

Stop writers and back up your entire trusted project, including keys and separate checkpoints. Run the old CLI against the original configuration first. A `POLICY` result means the verifier changed. Review the original server and its launch settings before scanning again. Read the [migration and rollback guide](https://github.com/Paraphern/rugsnare/blob/v1.10.0/product/MIGRATION.md) and [examples](https://github.com/Paraphern/rugsnare/blob/v1.10.0/docs/1.10.0.md).

## Check your download

- [npm package](https://www.npmjs.com/package/rugsnare/v/1.10.0) SHA-256 `7ec13e3a7b1c435d0746acb1165b2f6a0c74c61dd0cd9e7da83d2a689aee90bb`
- [Claude Desktop extension](https://github.com/Paraphern/rugsnare/releases/download/v1.10.0/rugsnare-1.10.0.mcpb) SHA-256 `8c1dfe6efe1adcff3a6a9948d85fd9d84ec29c9d728ea2a74114a2e599ed84b5`
- [Build attestation](https://registry.npmjs.org/-/npm/v1/attestations/rugsnare@1.10.0) · [Verification guide](https://github.com/Paraphern/rugsnare/blob/v1.10.0/docs/release-verification-1.10.0.md)
