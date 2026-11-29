# @transcend-io/mcp-server-assessment (Transcend) - contract drift record

Privacy/compliance assessment server. **83 npm releases in ~3 months** - the most active release cadence in the corpus. Package: [@transcend-io/mcp-server-assessment](https://www.npmjs.com/package/@transcend-io/mcp-server-assessment), ~11k installs/week.

**Window:** 2.1.2 -> 2.1.13 (11 releases). **Findings: 2 (both BREAKING).**

```
  [DRIFT] assessments_create (BREAKING) 2bd42eb112eb6b12 -> 5b4b21ea07dc784f
      removed parameter 'templateId' [loosen]
      'assessmentGroupId' became required [tighten]
  [DRIFT] assessments_prefill (BREAKING) 989a258d180eb688 -> ea79d83238e94313
      removed parameter 'templateId' [loosen]
      'assessmentGroupId' became required [tighten]
```

The caller impact is mixed but real: `templateId` disappears (calls passing it now fail validation unless additionalProperties is closed - verify your client), and every caller must now supply `assessmentGroupId` - a schema-valid 2.1.2 call is invalid on 2.1.13 with no release note announcing it.

**Repro** (boot requires `TRANSCEND_API_KEY`; dummy value is enough for contract capture):

```bash
mkdir tr && cd tr && npm init -y
# mcp.json: {"mcpServers":{"transcend":{"command":"node","args":["node_modules/@transcend-io/mcp-server-assessment/dist/cli.mjs"],"env":{"TRANSCEND_API_KEY":"dummy_for_scan"}}}}
npm i @transcend-io/mcp-server-assessment@2.1.2 && npx rugsnare@1.3.0 scan --config mcp.json --timeout 60000
npm i @transcend-io/mcp-server-assessment@2.1.13 && npx rugsnare@1.3.0 diff --config mcp.json --timeout 60000   # 2 BREAKING, exit 1
```

Baseline captured 2026-10-12 (rugsnare 1.3.0). Part of the [drift watch](../../audits/drift-watch/2026-10-12.md).


## 2026-11-07 window

2.1.2 -> 2.1.15: 2 findings (stable; the same `assessments_create` BREAKING pair - templateId removed, assessmentGroupId required; graded rugsnare 1.4.3). Pins: audits/drift-watch/pins/transcend@2.1.15.json. See audits/drift-watch/2026-11-07.md.

## 2026-11-29 watch

RugSnare 1.4.3 found **14** changes between fresh installs of `2.1.15` and `2.3.0`, and **15** findings against the archived `2.1.2` baseline. [Latest capture](../../audits/drift-watch/pins/transcend@2.3.0.json). [Corpus report](../../audits/drift-watch/2026-11-29.md).

## Migrating assessments_list sortBy from status to statusRank

When upgrading `@transcend-io/mcp-server-assessment` from **2.1.19 to 2.1.20**, update clients that explicitly request status ordering:

| Tool | Arguments in 2.1.19 | Arguments in 2.1.20 |
| --- | --- | --- |
| `assessments_list` | `{"sortBy":"status"}` | `{"sortBy":"statusRank"}` |

The earlier MCP server translated `status` to the GraphQL sort field `statusRank`. Version 2.1.20 takes the enum value directly. The old argument therefore fails MCP input validation. The upstream test changes the caller's input and keeps the same expected backend sort field. [Implementation and test](https://github.com/transcend-io/tools/commit/1f2072c5538049d85559a900a17e4e4c4c930944)

The archived RugSnare captures bracket the change. Read the enum from both snapshots without credentials or a live Transcend account, from the repository root:

```sh
node -e "for (const v of ['2.1.15','2.3.0']) { const p = require('./audits/drift-watch/pins/transcend@' + v + '.json'); console.log(v, p.servers.transcend.tools.assessments_list.inputSchema.properties.sortBy.enum); }"
```

Both snapshots accept `title` and `submittedAt`. The earlier snapshot lists `status` and the later one lists `statusRank`.
