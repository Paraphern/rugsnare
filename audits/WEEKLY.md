# MCP Drift Watch - weekly report

**Run:** 2026-12-28 · pinned baselines from `audits/watch-list.json` (advance a pin deliberately, via PR, when you accept a new contract). Method: pin -> install latest -> `rugsnare diff`.

**Total findings since baselines: 316**

| server | package | pinned -> latest | findings | status |
|---|---|---|---|---|
| chrome-devtools | chrome-devtools-mcp | 1.8.0 -> 1.17.0 | - | diff-failed |
| azure-devops | @azure-devops/mcp | 2.5.0 -> 2.11.1 | 119 | ok |
| currents | @currents/mcp | 2.3.3 -> 2.10.0 | 62 | ok |
| hostinger | hostinger-api-mcp | 2.4.0 -> 7.3.0 | 79 | ok |
| notion | @notionhq/notion-mcp-server | 2.4.1 -> 2.7.0 | 1 | ok |
| heroku | @heroku/mcp-server | 1.2.5 -> 1.3.0 | 35 | ok |
| context7 | @upstash/context7-mcp | 4.0.4 -> 4.9.20 | 4 | ok |
| sentry | @sentry/mcp-server | 0.42.0 -> 4.9.0 | - | diff-failed |
| launchdarkly | @launchdarkly/mcp-server | 0.7.0 -> 0.7.2 | 16 | ok |

Full audit with receipts: [npm-top-mcp-drift-2026-10.md](npm-top-mcp-drift-2026-10.md). Tool: [rugsnare](https://www.npmjs.com/package/rugsnare).

## azure-devops - drift excerpt

```
  [DRIFT] core_list_project_teams (LOOSENED) 7a520cf0f4d8cdb6 -> c0e3bcc849f2456c
  [DRIFT] core_list_projects (LOOSENED) 1b46d421cb4d1998 -> 810626028c3a6174
  [DRIFT] core_get_identity_ids (LOOSENED) 946ecb63377c97d7 -> cd3f488f5b07b34a
  [NEW ] work e1e2da6b515500ae
  [NEW ] work_iteration_write 31c1b708b27ee429
  [NEW ] work_capacity_write d8a325e381c9ba25
  [NEW ] pipelines_build bc2952bd3f9ed654
  [NEW ] pipelines_build_log 071723e68a1cb4cc
  [NEW ] pipelines_definition d189fc61ebdfa118
  [NEW ] pipelines_run ec26d71f0a4d48de
  [NEW ] pipelines_artifact 18e8762d1fab0366
  [NEW ] pipelines_write 4a493cee3cfae853
```

## currents - drift excerpt

```
  [NEW ] currents-list-audit-log ea850aa4605ec90d
  [DRIFT] currents-list-actions (BREAKING) [REVIEW_REQUIRED] 75bcb5c277076c4d -> aa2e4769eead1735
  [DRIFT] currents-create-action (BREAKING) f1b1edd894a7099b -> e3f867a764d4cb14
  [DRIFT] currents-get-action (BREAKING) e46fc5be47051043 -> e72c3dcdf8ec975e
  [DRIFT] currents-update-action (BREAKING) 09bdf0604251f8b6 -> c7031b96c602a810
  [DRIFT] currents-delete-action (BREAKING) df52ca10adfbb6d5 -> d54671541f73c216
  [DRIFT] currents-enable-action (BREAKING) e231575cef6fe4e1 -> c4a8fb6533ca98fa
  [DRIFT] currents-disable-action (BREAKING) 67284654b2e0d000 -> af42d34594c62a10
  [DRIFT] currents-list-affected-tests (BREAKING) bb74c6df47c56c16 -> 5145b8c06295e012
  [DRIFT] currents-get-affected-test-executions (BREAKING) [REVIEW_REQUIRED] c4b39c1ca203a511 -> 82e70a030f795f2c
  [NEW ] currents-get-action-executions 7b3325c7ebb570fb
  [DRIFT] currents-get-projects (ANNOTATION) 7d7c201bd43eb51e -> f3b4d0b3ed72ef99
```

## hostinger - drift excerpt

```
  [DRIFT] (identity) (IDENTITY)
  [DRIFT] (server instructions) (INSTRUCTIONS) dd89e68a09a5e546 -> 4ea78d869604f758
  [NEW ] audit-hosting/SKILL.md (resource) 721bd0a5b0db0549
  [NEW ] audit-vps/SKILL.md (resource) e0a00f1412fb7982
  [NEW ] connect-domain/SKILL.md (resource) fb06ea81ec871578
  [NEW ] hostinger-connect/SKILL.md (resource) 3d92f0ab61ca2556
  [NEW ] deploy-to-hosting/SKILL.md (resource) 5f0ed3a42707c09d
  [NEW ] deploy-to-vps/SKILL.md (resource) bc5c21a5ff1357cb
  [DRIFT] hostinger-headless/SKILL.md (resource) a58a5d028a799a8a -> a58a5d028a799a8a
  [NEW ] hostinger-headless/check-findings.mjs (resource) 0c69f1dff3977b5f
  [NEW ] hostinger-headless/connect/SKILL.md (resource) e9083a01dbddfbb8
  [NEW ] hostinger-headless/connect/bootstrap.mjs (resource) b44166da80115afd
```

## notion - drift excerpt

```
  [DRIFT] (identity) (IDENTITY)
```

## heroku - drift excerpt

```
  [DRIFT] list_apps (LOOSENED) [REVIEW_REQUIRED] ece815b5aa8564e1 -> e6cc9669051a2f53
  [DRIFT] get_app_info (LOOSENED) [REVIEW_REQUIRED] 35dab0520d88276d -> 6f1033e1da311abb
  [DRIFT] create_app (LOOSENED) d3562895736705cd -> f8d8a7033c52e4f4
  [DRIFT] rename_app (LOOSENED) [REVIEW_REQUIRED] a62b015cff2c4548 -> 7772a96c13b18520
  [DRIFT] maintenance_on (LOOSENED) [REVIEW_REQUIRED] 0769ff6fae6a743e -> dcd3b646c812a547
  [DRIFT] maintenance_off (LOOSENED) [REVIEW_REQUIRED] d0c1d0f6cc7ccd2d -> c40793799a86f0a3
  [DRIFT] get_app_logs (LOOSENED) [REVIEW_REQUIRED] 213d2848b1d5b3a5 -> 6bf957751ceec492
  [DRIFT] list_private_spaces (LOOSENED) [REVIEW_REQUIRED] 36e63fce5ccbf8af -> 8b7979cde48db013
  [DRIFT] list_teams (LOOSENED) [REVIEW_REQUIRED] dca82d220f77c0c7 -> ddc7490878ddfe02
  [DRIFT] list_addons (LOOSENED) [REVIEW_REQUIRED] f1881fb4d6acccad -> 7f7e99021986b453
  [DRIFT] get_addon_info (LOOSENED) [REVIEW_REQUIRED] d2b27b0c58eb0d28 -> ed9ef5e7ce014032
  [DRIFT] create_addon (BREAKING) [REVIEW_REQUIRED] 905b74fcbd1a31e6 -> 0717d74c4348beac
```

## context7 - drift excerpt

```
  [DRIFT] resolve-library-id (COSMETIC) [REVIEW_REQUIRED] ed9fc7c1ab0004f2 -> c7147a626192c5ee
  [DRIFT] query-docs (EXPANDED) [REVIEW_REQUIRED] 219df2124ef8c1a3 -> 2eeee2164fd8ca96
  [DRIFT] (server instructions) (INSTRUCTIONS) ffbbb87c191c9e1e -> daff37b992b1b083
  [NEW ] context7-mcp (resource) 38bc53925d6aa621
```

## launchdarkly - drift excerpt

```
  [DRIFT] get-audit-log-entries (EXPANDED) b94f0dedfd785cac -> 43f3761b2bac4d76
  [DRIFT] create-feature-flag (EXPANDED) 0dd921a1c28c610b -> 413a9da09106d59a
  [NEW ] list-metrics 295e42ca0f080a2d
  [NEW ] create-metric 64173c079ac0e990
  [NEW ] get-metric 84cdf6706dc6e59f
  [NEW ] update-metric cbb97ce6b198835c
  [NEW ] list-experiments 10bae8ce998e8e15
  [NEW ] create-experiment 6d74b501ac332500
  [NEW ] get-experiment b3a9d494411a9390
  [NEW ] update-experiment dce3158562c35b16
  [NEW ] create-experiment-iteration 706dcef8a4e5cbc6
  [NEW ] list-experiments-any-environment 0937f7eec2db3ce7
```
