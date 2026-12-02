# MCP Drift Watch - weekly report

**Run:** 2026-12-01 · pinned baselines from `audits/watch-list.json` (advance a pin deliberately, via PR, when you accept a new contract). Method: pin -> install latest -> `rugsnare diff`.

**Total findings since baselines: 334 (Chrome DevTools row corrected on 2026-12-02)**

| server | package | pinned -> latest | findings | status |
|---|---|---|---|---|
| chrome-devtools | chrome-devtools-mcp | 1.8.0 -> 1.14.0 | 33 | [archived snapshot recount](drift-watch/2026-11-29-diffs.json) |
| azure-devops | @azure-devops/mcp | 2.5.0 -> 2.11.1 | 119 | ok |
| currents | @currents/mcp | 2.3.3 -> 2.8.0 | 52 | ok |
| hostinger | hostinger-api-mcp | 2.4.0 -> 6.6.0 | 77 | ok |
| notion | @notionhq/notion-mcp-server | 2.4.1 -> 2.6.1 | 1 | ok |
| heroku | @heroku/mcp-server | 1.2.5 -> 1.2.15 | 33 | ok |
| context7 | @upstash/context7-mcp | 4.0.4 -> 4.9.1 | 3 | ok |
| sentry | @sentry/mcp-server | 0.42.0 -> 0.51.0 | 0 | clean |
| launchdarkly | @launchdarkly/mcp-server | 0.7.0 -> 0.7.2 | 16 | ok |

Chrome DevTools was rechecked offline using the saved [1.8.0](drift-watch/pins/chrome-devtools@1.8.0.json) and [1.14.0](drift-watch/pins/chrome-devtools@1.14.0.json) tool pins. The separate 1.12.0 → 1.14.0 comparison has eight changes. The precise failure in the original weekly collection is unconfirmed. Other rows retain their original results.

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
  [DRIFT] currents-list-actions (BREAKING) 75bcb5c277076c4d -> bc48eca464642f65
  [DRIFT] currents-create-action (BREAKING) f1b1edd894a7099b -> e3f867a764d4cb14
  [DRIFT] currents-get-action (BREAKING) e46fc5be47051043 -> e72c3dcdf8ec975e
  [DRIFT] currents-update-action (BREAKING) 09bdf0604251f8b6 -> c7031b96c602a810
  [DRIFT] currents-delete-action (BREAKING) df52ca10adfbb6d5 -> d54671541f73c216
  [DRIFT] currents-enable-action (BREAKING) e231575cef6fe4e1 -> c4a8fb6533ca98fa
  [DRIFT] currents-disable-action (BREAKING) 67284654b2e0d000 -> af42d34594c62a10
  [DRIFT] currents-list-affected-tests (BREAKING) bb74c6df47c56c16 -> 5145b8c06295e012
  [DRIFT] currents-get-affected-test-executions (BREAKING) c4b39c1ca203a511 -> 82e70a030f795f2c
  [NEW ] currents-get-action-executions 7b3325c7ebb570fb
  [DRIFT] currents-get-projects (NOTATION) 7d7c201bd43eb51e -> f3b4d0b3ed72ef99
  [DRIFT] currents-get-project (BREAKING) f47876b3693cb117 -> 37de59aa9c384264
```

## hostinger - drift excerpt

```
  [DRIFT] (identity) (IDENTITY)
  [NEW ] audit-hosting/SKILL.md (resource) 721bd0a5b0db0549
  [NEW ] audit-vps/SKILL.md (resource) e0a00f1412fb7982
  [NEW ] connect-domain/SKILL.md (resource) fb06ea81ec871578
  [NEW ] deploy-to-hosting/SKILL.md (resource) 5f0ed3a42707c09d
  [NEW ] deploy-to-vps/SKILL.md (resource) bc5c21a5ff1357cb
  [DRIFT] hostinger-headless/SKILL.md (resource) a58a5d028a799a8a -> a58a5d028a799a8a
  [NEW ] hostinger-headless/check-findings.mjs (resource) 0c69f1dff3977b5f
  [NEW ] hostinger-headless/connect/SKILL.md (resource) e9083a01dbddfbb8
  [NEW ] hostinger-headless/connect/bootstrap.mjs (resource) b44166da80115afd
  [NEW ] hostinger-headless/connect/launch.mjs (resource) 9bf2122178fc711a
  [NEW ] hostinger-headless/connect/launch.sh (resource) 4301d2ca698549b5
```

## notion - drift excerpt

```
  [DRIFT] (identity) (IDENTITY)
```

## heroku - drift excerpt

```
  [DRIFT] list_apps (LOOSENED) ece815b5aa8564e1 -> b79f04decf65996c
  [DRIFT] get_app_info (LOOSENED) 35dab0520d88276d -> eaf6e2824a792635
  [DRIFT] create_app (LOOSENED) d3562895736705cd -> f8d8a7033c52e4f4
  [DRIFT] rename_app (LOOSENED) a62b015cff2c4548 -> d8a1f3089e2c38d4
  [DRIFT] maintenance_on (LOOSENED) 0769ff6fae6a743e -> b5e6fd9687b83925
  [DRIFT] maintenance_off (LOOSENED) d0c1d0f6cc7ccd2d -> 0b3a2d6dd9ceca0d
  [DRIFT] get_app_logs (LOOSENED) 213d2848b1d5b3a5 -> ae834d7e3a619c36
  [DRIFT] list_private_spaces (LOOSENED) 36e63fce5ccbf8af -> 04e76cfe86561d0e
  [DRIFT] list_teams (LOOSENED) dca82d220f77c0c7 -> 411a6d3a4717f519
  [DRIFT] list_addons (LOOSENED) f1881fb4d6acccad -> 8028b561960b72c6
  [DRIFT] get_addon_info (LOOSENED) d2b27b0c58eb0d28 -> 0d6b9ab1f5edd583
  [DRIFT] create_addon (LOOSENED) 905b74fcbd1a31e6 -> 19da0d9d8c6e3e9a
```

## context7 - drift excerpt

```
  [DRIFT] resolve-library-id (COSMETIC) ed9fc7c1ab0004f2 -> 0eb8beaf2eaa94d3
  [DRIFT] query-docs (EXPANDED) 219df2124ef8c1a3 -> 826f4583902e91c2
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
