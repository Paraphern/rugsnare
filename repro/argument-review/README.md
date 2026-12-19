# Read-only argument review experiment

Run from the repository root with Node.js 24. No external service, registry, credential or paid model is needed. The script creates temporary keys and pins, drives the development proxies and removes the temporary project directories afterward. Local diagnostics go to stderr.

```sh
node repro/argument-review/run.mjs > ../argument-observed.json
diff -u repro/argument-review/expected.json ../argument-observed.json
(cd product && node --test test/argument-review.test.js)
```

The [15 definition pairs and 21 example calls](../approval-scope/cases.mjs) use hand-written expectations for both input schemas. The first column below counts requests received by the inert fixture. Each mode used enforce and reviewed text. The runner asserts equal per-case outcomes on stdio streams and actual loopback HTTP connections. Each transport completed 21 calls per mode, including local refusals.

| Receiver counts per transport | Argument mode off | Shadow | Verified read |
| --- | ---: | ---: | ---: |
| Shared inputs | 4/13 | 4/13 | 5/13 |
| Only the new schema accepts | 0/5 | 0/5 | 0/5 |
| Only the previous schema accepts | 0/2 | 0/2 | 0/2 |
| Unsupported | 0/1 | 0/1 | 0/1 |

All modes forwarded the unchanged tool, reordered keys and two wording controls using the approved presentation. Every word, digit, mixed and output change stayed under review. The only additional call used `enum_more` with `selection: "a"`. Its sibling `selection: "b"` stayed blocked. The runner checks the returned value and counts the exact request IDs at the receiver. It also checks unchanged signed pin bytes.

Only `enum_more` received an explicit signed exception. The fixture's operation reads a frozen label map. The receiver records calls separately. This establishes what that local operation does, independently of any read-only annotation. The test does not establish read-only behavior for another implementation or a remote server.

Six additional verified-read probes per transport are outside the table. A vault placeholder resolving to the old value passed and one resolving to the new value stopped. No call passed during a partial listing or after the last page of client-managed pagination. A subsequent complete listing allowed the shared value again. Revocation then stopped it.

The [product tests](../../product/test/argument-review.test.js) also run the CLI with a real child process and cover malformed, incomplete or changed evidence. The [operator guide](../../docs/argument-review.md) explains the trust assumptions and recovery steps. These measurements are synthetic and separate from any external team's deployment.
