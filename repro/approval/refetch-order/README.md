# Compare the order of refetch and dispatch

This check implements the timing categories discussed in [OpenSSF #64](https://github.com/ossf/ai-ml-security/issues/64#issuecomment-7855304390). It also keeps trials with no second call separate. Proxy discovery never counts as a client request.

## First check the recording

From this checkout, using Python 3.12 with no external packages, run

```sh
lab=repro/approval/refetch-order
python3 "$lab/test_recount.py"
work=$(mktemp -d)
python3 "$lab/recount.py" > "$work/recorded.csv"
diff -u "$lab/reference.csv" "$work/recorded.csv"
```

This checks [the December 18 measurements](../results-1.8.0/) with the [existing validator](../../client-matrix/check.py). It counts 540 completed trials and 9 excluded attempts before filtering. The timing table covers 240 trials with an edit (01 and 02), plus 120 key-order controls (05). The remaining 180 sessions have no catalog change notification. Destination experiments are separate. This offline count uses no client or model service.

## Compare a fresh repetition

To collect new evidence, follow the [isolated client replay](../../client-matrix/README.md#replay) using the [verified 1.8.0 release](../../../docs/release-verification-1.8.0.md) of [RugSnare](https://github.com/Paraphern/rugsnare) as the product directory in a disposable copy. Use the specified versions and local scripted providers. Keep all attempts, including exclusions. Run from the checkout root with `fresh` set to the absolute path of your separate results directory.

```sh
lab=repro/approval/refetch-order
work=$(mktemp -d)
python3 "$lab/recount.py" --dir "$fresh" > "$work/fresh.csv"
diff -u "$lab/reference.csv" "$work/fresh.csv"
```

Differences are useful. To isolate one client and separate grant methods, run

```sh
python3 "$lab/recount.py" --client copilot --detail > "$work/base-detail.csv"
python3 "$lab/recount.py" --dir "$fresh" --client copilot --detail > "$work/new-detail.csv"
diff -u "$work/base-detail.csv" "$work/new-detail.csv"
```

The single-client option accepts a complete 180-session file for that client. Missing trials, different versions and incomplete attempts will fail validation. Report the client version, condition, grant method, number of attempts and aggregate differences. Do not share private paths, credentials, arguments or full client logs.

## Interpreting the columns

- The four timing counts sum to `n`. A client requested the catalog before the second call, only afterward, never again in the recorded exchange, or sent no second call. The last category takes precedence even if the client refetched.
- A request before a call does not prove what the user saw. Without a prior refetch, approval after rediscovery is unresolved.
- `explicit_denial` and `accepted` are separate outcome counts. In the archived proxy trials for Copilot with an edit, only two calls had an explicit denial. The other 38 trials had no second client call.
- The mock accepted a dispatch by name. Its fixed reply provides no evidence about which implementation ran. The [separate local marker test](../execution-marker/) uses a new instrumented fixture for that question.

OpenAI Codex prepared and tested this counter for Paraphern. Recounting the original data is not independent replication.
