# Cost of checking an explicit destination

This local benchmark compares two settings on the same RugSnare build. Both use the CLI in enforce mode. The only configuration difference is `--target-mode off` versus `--target-mode enforce` with a reusable signed approval and a trusted context file. The measure includes the target check, associated event logging and any serialization work.

## Measured on the 1.8.0 release candidate

All **80,000 timed calls** and **3,200 warmups** reached the mock and had correlated replies. Target enforcement increased median round-trip time in both pairs, by 0.212 and 0.102 ms over stdio and by 0.031 and 0.066 ms over HTTP.

Combined throughput was 48.3% lower over stdio and 2.6% lower over HTTP with target checks enabled. The two protected stdio runs differed substantially at 5,472 and 10,101 calls per second. Both runs are included. The difference between settings also includes run-to-run variation on a shared machine.

| Transport | Pair | Target | Calls/s | p50 ms | p95 ms | p99 ms | Peak RSS MiB |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| stdio | 1 | off | 13139 | 0.250 | 0.540 | 1.068 | 194.6 |
| stdio | 1 | enforce | 5472 | 0.462 | 1.692 | 4.103 | 192.3 |
| stdio | 2 | enforce | 10101 | 0.314 | 0.710 | 1.725 | 193.3 |
| stdio | 2 | off | 14385 | 0.212 | 0.506 | 1.092 | 189.2 |
| http | 1 | off | 4685 | 0.722 | 1.407 | 3.092 | 255.4 |
| http | 1 | enforce | 4672 | 0.753 | 1.334 | 2.441 | 266.5 |
| http | 2 | enforce | 4618 | 0.756 | 1.384 | 2.858 | 263.7 |
| http | 2 | off | 4859 | 0.690 | 1.266 | 2.976 | 268.2 |

Peak RSS covers the four proxy processes together. [The JSON results](results.json) also include starting and ending RSS, sample counts, maximum latency and per-run evidence totals.

The run used an installed local candidate on Linux x64, Node.js 24.24.0, nine reported logical CPUs and a memory-backed temporary filesystem. The tested archive was `rugsnare-1.8.0.tgz` with SHA-256 `ae00f260f6c81d467c333e02e25f3102ca49e72b38b92029a04a92e2aeb9c181`. This was a local build. Its source fingerprint is recorded separately in the JSON file.

## Repeat or inspect

Use Linux with readable `/proc`, Node.js 18.20 or newer and a writable temporary filesystem. No credentials, external service, install step or third-party benchmark package is needed. From this directory, check [the archived measurements](results.json) and regenerate the table.

```sh
node verify.mjs
```

For a new measurement, point the runner at a local RugSnare package directory containing `package.json` and `src/`. The example uses the checkout. For an installed candidate, replace `../../product` with the path to its `node_modules/rugsnare` folder. Choose a quiet machine and leave the package unchanged throughout the run.

```sh
pkg=../../product
node run.mjs "$pkg" > fresh.json
node verify.mjs fresh.json "$pkg"
```

The runner prints progress on stderr and emits JSON on stdout only after all checks pass. The verifier checks the plan, counts, timing arithmetic, percentile order and memory bounds. A second argument also checks the product version and source fingerprint. The SHA-256 input consists of the sorted top-level `src/*.js` and `src/*.mjs` filenames, each followed by a zero byte, its file bytes and a zero byte. It identifies the code used here. It does not authenticate a package.

## Method

Each run starts four separate CLI proxies with fresh private directories, signed tool pins, the same one-hour approval age limit, fail-closed configuration and local event logging. The harness launches the package's `src/cli.js` entry point with Node. The stdio proxies spawn [a local fixture](mock.mjs) over pipes. Each HTTP proxy and upstream listens on its own ephemeral IPv4 loopback port. HTTP clients use keep-alive. Each session has one outstanding request at a time.

After initialization and catalog discovery, each session warms up with 100 calls. All four sessions then start 2,500 timed calls each, for 10,000 calls per run. Each transport runs two pairs in opposite order to reduce ordering bias. That makes 80,000 timed calls and 3,200 warmups. Each session stays below the stdio correlation limit of 4,096 request IDs.

The mock accepts only the approved synthetic workspace and the next item number. The controller checks each reply ID and item. After each run it checks the mock's own acceptance count and pairs every proxy dispatch with a unique result event. It also checks for a matching target event on each protected call and no such events when target checks are off. These checks include warmups.

- Latency uses the controller's monotonic clock from request construction through response parsing and validation. Percentiles use the nearest rank among the 10,000 timed calls in each run.
- Throughput divides completed timed calls by elapsed wall time across all four sessions. The comparison combines the two runs for each setting by summing calls and elapsed time.
- RSS is the sum of the four proxy processes' Linux `VmRSS` readings just after warmup, every 100 ms and at the end. The controller and mock processes are excluded. Shared pages may count more than once. Sampling can miss short spikes.

## Limits

Only small, successful reads with a stable ID are measured. No AI client, model, TLS, external network, approval prompt, file rotation, denial, single-use reservation or mixed traffic is involved. Latencies include local transport and scheduling. CPU contention, filesystem speed, garbage collection and the controller affect the observations. These short runs provide no production capacity estimate, performance guarantee or long-term memory leak assessment.
