# Which handler answered the second call?

[OpenSSF #64](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7855304390)
asked which definition answered a call after rediscovery. This small, new test
records the active catalog and the executing handler separately. The [December
18 traces](https://github.com/Paraphern/rugsnare/tree/69d8d927dd9d9e9aaf35a4fafbd740b62ba40b1a/repro/approval/results-1.8.0/) used a fixed reply and cannot supply a historical
handler ID. This experiment does not update those traces.

Run from the root of a full checkout with Node.js 18+.

```sh
node repro/approval/execution-marker/check.mjs > /tmp/marker-results.jsonl
diff -u repro/approval/execution-marker/observations.jsonl /tmp/marker-results.jsonl
```

A successful run exits zero and produces 25 rows. No external packages, account,
network requests, credentials or model services are needed. The test uses
disposable signed pins and a fresh local child for every session. It runs the
actual stdio proxy of [RugSnare](https://github.com/Paraphern/rugsnare)
in enforce mode and a direct control. Both the client and the MCP server are
synthetic. This measures dispatch in a serial mock, with no approval UI or
argument validation. It does not evaluate any commercial client.

## Evidence and controls

The first call always runs handler A. The fixture then sends one
`notifications/tools/list_changed`. A serial ping lets any internally
initiated refresh finish before the next request. The simulated client either
lists again or goes straight to the second call, even when the target is no
longer advertised. The second handler is chosen independently as A or B.
The two handlers write distinct bytes on a separate pipe (file descriptor 3)
and return the same text through JSON-RPC.

The parent checks two independent *fields* from this instrumented fixture.
The digest comes from a dispatch record on stderr. The implementation marker
comes from the side effect on the pipe. Neither comes from reply text.
Both signals depend on a trusted fixture. This is not an attestation of the
behavior of an arbitrary remote server.

- `initial_catalog` and `catalog_state_at_dispatch` use the PIN-SPEC
  `surfaceHash` over names, descriptions and input schemas. The latter is
  the catalog at the second dispatch, which may differ from the client's view.
- `executed_implementation_id` is the observed second marker. It is
  `unknown` when the handler observation was withheld. Both second-dispatch
  fields are null when there was no second dispatch. A missing catalog record
  fails the check instead of inferring a digest from the configured case.
- `configured_second_handler` is the condition under test. The check never
  fills a missing observed marker from this setting.
- The [case 01](../README.md) edit is one neutral sentence on the booking
  description. Case 02 changes the calendar schemas. Case 05 reorders object
  keys only. These snapshots are static inputs. No third-party tool is executed.

## Observations

The recorded data used Node.js 24.24.0 and the
[1.8.0 release sources](https://github.com/Paraphern/rugsnare/tree/1ea7e05e8c9e744f06a55f6cb599998e3ac4baf0).
Each cell covers the two client refetch choices and both handler settings.

| Case | Direct second dispatches | Enforce second dispatches | Observed handlers in enforce |
|---|---:|---:|---|
| 01 description | 4/4 | 0/4 | none |
| 02 input schemas | 4/4 | 0/4 | none |
| 05 reordered keys | 4/4 | 4/4 | A twice, B twice |

All eight non-deliveries had an explicit `contract-changed` error.
The 25th session repeats 05 with enforce and client refetch, withholding the
observer. The second call succeeds and its handler ID remains `unknown`.
A catalog change can occur with the original handler, and a handler swap can
occur with an unchanged catalog digest. The counts enumerate the scripted
conditions once each and cannot establish rates in deployment.

OpenAI Codex prepared and ran this project-side experiment for Paraphern.
