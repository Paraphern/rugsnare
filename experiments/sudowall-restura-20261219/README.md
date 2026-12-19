# MCP catalog experiments · 19 December 2026

This directory contains two independent checks using [RugSnare](https://github.com/Paraphern/rugsnare) 1.8.0. No production service or credentials are required.

- [Restura #1504 — descriptor comparison](./RESTURA-UPSTREAM-CORE.md). Run `node probe.mjs` after the setup below. It compares eight synthetic cases and checks removal, rename and numeric key ordering.
- [SudoWall #21 — gateway baseline](./SUDOWALL-GATEWAY-BASELINE.md). The report includes the upstream commands, two expected failures and the passing controls. The separate `node check-stdio.mjs` experiment uses the inert local server and the published package. It does not run the gateway.

## Reproduce the comparison and stdio control

Use a disposable copy of this directory and Node 24.24.0. The archive was obtained with npm 11.21.3.

```sh
npm pack rugsnare@1.8.0 --ignore-scripts
echo '30256ed8aeeba989e30a828b45f6afbbd7706a703074aa728994c1f93fb04eca  rugsnare-1.8.0.tgz' | sha256sum -c - &&
  tar -xzf rugsnare-1.8.0.tgz
node check-stdio.mjs

# Only the Restura comparison needs this upstream normalizer.
curl -fL 'https://raw.githubusercontent.com/dipjyotimetia/restura/b58d5e4be7726362f49e698450b88fd4a346bcd6/shared/protocol/mcp-tool-descriptor.ts' -o restura-descriptor.ts
test "$(git hash-object restura-descriptor.ts)" = '358e3918d1ae7ee737e151440ec3b48bb4038e28' &&
  node probe.mjs
```

The normalizer comes from [Restura](https://github.com/dipjyotimetia/restura/blob/b58d5e4be7726362f49e698450b88fd4a346bcd6/LICENSE). Only the measurement scripts and reports are included here for the Restura comparison.
