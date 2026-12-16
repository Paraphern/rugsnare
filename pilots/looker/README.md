# Looker dev_mode regression examples

RugSnare 1.7.2 accepts both keys together under a required-only schema. A required boolean and a closed object together accept just the two intended calls in this sample. The closed-object policy is optional and would also reject unrelated extension keys.

From this checkout with Node 24, run `node pilots/looker/check.mjs`. No dependencies, network calls or Looker access are needed. The script asserts 28 outcomes using the same compareExamples function as rugsnare impact. It checks each schema's acceptance independently, so a request that was already invalid does not count as a new break.

## Evidence and limits

- [stealthmike1's report](https://github.com/googleapis/mcp-toolbox/issues/4850) is the source of the four observed workspace results on v1.17.0. No workspace was accessed in this experiment.
- The baseline transcribes the [expected inputSchema in PR 4858](https://github.com/googleapis/mcp-toolbox/blob/f9be42b3ffe4d744291d50b9d42800f8b659e1a3/tests/looker/looker_mcp_test.go#L969-L981). This is a test fixture. It agrees with the [boolean default](https://github.com/googleapis/mcp-toolbox/blob/b096f24697c1379672373404be5037e168694ff1/internal/tools/looker/lookerdevmode/lookerdevmode.go#L77) and [manifest generation](https://github.com/googleapis/mcp-toolbox/blob/b096f24697c1379672373404be5037e168694ff1/internal/server/mcp/v20260728/manifests.go#L81-L121). The [prebuilt description](https://github.com/googleapis/mcp-toolbox/blob/b096f24697c1379672373404be5037e168694ff1/internal/prebuiltconfigs/tools/looker-dev.yaml#L88-L98) names enable.
- All requests are synthetic. closedOnly adds additionalProperties=false. requiredOnly removes the default and requires devMode. both applies the two changes together. Only the baseline models the existing schema.
- Code inspection suggests a separate runtime test. [ParseParams](https://github.com/googleapis/mcp-toolbox/blob/b096f24697c1379672373404be5037e168694ff1/internal/util/parameters/parameters.go#L188-L200) looks up declared names and applies the default for a missing or nil value. JSON Schema rejects explicit null here. Check server-side rejection before a workspace update with a mock, including null and conflicting keys if strict behavior is intended. Schema validation alone cannot prove that behavior.

## Repeat after a change

Run `node pilots/looker/check.mjs /path/to/tools-list.json` with a local, sanitized tools/list result or JSON-RPC response containing exactly one dev_mode tool. The extra capture column uses that schema. Only the synthetic example IDs and verdicts are printed. Exit 0 means the seven results match the strict candidate. A discrepancy or unknown result exits 1. Keep the snapshot local. The check cannot evaluate description accuracy or prove that calls reached Looker.

## Recorded offline output

```text
RugSnare 1.7.2 offline inputSchema checks
case	baseline	closedOnly	requiredOnly	both
off	accepted	accepted	accepted	accepted
on	accepted	accepted	accepted	accepted
empty	accepted	accepted	rejected	rejected
docKey	accepted	rejected	rejected	rejected
conflict	accepted	rejected	accepted	rejected
null	rejected	rejected	rejected	rejected
string	rejected	rejected	rejected	rejected
```
