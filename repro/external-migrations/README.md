# Nine external MCP migration checks

The linked comments give the input, outcome and scope of each independent local check. A report in an issue is not an upstream endorsement.

| Project | Version or revision | Observation |
|---|---|---|
| n8n-as-code | npm 2.1.2 | A mixed catalog leaves executions enabled even though the single-execution dispatch name is absent. |
| Notion | npm 2.1.0, 2.2.1 | Both stdio servers sent the expected POST path to a loopback API and returned the fixture row. Hosted 400 remains unverified. |
| Treevu | f73a00f / cli-market-core 1.12.76 | The replacement wraps store and country data in separate fields. Legacy stdio results also carry deprecation metadata. |
| PinkyBot | 53b6e2d | Four configuration tests passed. Task tools lost the planning classification. Independently, SDK 0.1.81 and 0.2.82 both reported pending at background startup and connected with alwaysLoad in a delayed local server test. |
| Amplifier | module 0.3.1, abfbec2 | Discovery preserved both the input schema and text/plain resource type with mcp 1.24.0 and 2.0.0. |
| Torque | 55b9db3 | The advertised optional PR fields are present and the existing fake-worker forwarding test passes. |
| Qubership | 3352880 | Both proposed aliases are rejected by the current Go validator. The published enum also omits them. |
| VS Code | 1.127.0, 1.139.0 | One array without items makes the Copilot normalizer throw on the whole tool batch in either order. Both explicit items controls pass. |
| Elementor Core | 4.3.0, 4.4.0 | With the same paragraph edit, default and static sibling images pass, while two dynamic image fixtures fail on both releases. No Pro registry or original production document. |

## Replay the descriptor comparison

Run Python 3 and Node.js with absolute paths to the three installed executables:

    python3 compare.py /path/to/rugsnare /path/to/mcpdiff /path/to/mcp-diff > run.jsonl

The tested CLIs were rugsnare@1.7.2, @mcp-contracts/cli@0.10.0, and paulochastinet/mcp-diff at 74cd12287c49122440f5163ef44fcb15aca08b6b. Each CLI reads the same before/after catalogs from a local stdio fixture. comparison.jsonl records their full change lists, RugSnare migration hints and exit codes. The exit policies differ.

Notion and Torque use selected real definitions; Treevu uses subsets of two profiles from the same package. The n8n name-only case intentionally omits distinguishing schemas. Amplifier is an identical-wire control. VS Code is a minimal synthetic schema correction. Qubership's expanded enum is a proposed change, not a released version. PinkyBot and Elementor were tested behaviorally; neither is counted in the seven catalog comparisons.

## Project probes

The probes directory contains the case-specific test inputs. Some need an upstream checkout or a local test installation. Run relative to a working directory containing the indicated inputs. No hosted credentials are needed.

- n8n: unpack @n8n-as-code/mcp@2.1.2 into n8npkg/package and run the Node probe from that directory's parent (place the probe beside n8npkg).
- Notion: unpack both official packages into notion-2.1.0/package and notion-2.2.1/package with dependencies, create notion/, then run the Python probe.
- Treevu: make the f73a00f checkout available at tree/src, install dependencies, and run tree-check.py without HTTP proxy variables. Run tree-stdio.py with cli-market-core==1.12.76.
- Amplifier: put the abfbec2 checkout at amp/src and run amp-check.py separately in both SDK environments.
- PinkyBot: run pink-check.py in each claude-agent-sdk environment. For the project integration run pytest -k produced_core_entries_win_over_all_removal_sources in 53b6e2d.
- Torque: from the checkout run PYTHONPATH=.:tests python -m unittest test_mcp_scoping.MCPScopingTests.test_engineer_merge_passes_pr_title_body_to_worktree_merge.
- Qubership: put the included severity_test.go next to the upstream Severity.go and run go test -v Severity.go severity_test.go.
- VS Code: build the corresponding shipped normalizeToolSchema module with its repository imports and dependencies, expose it as vs/normalizer.cjs next to vs-check.cjs and run the Node probe.
- Elementor: load check.php in a local WordPress 7.1.4 Playground with the indicated Core plugin active and /pilot writable. Use a disposable site; this test creates local posts.

## Published issue reports

- [EtienneLescot/n8n-as-code/630](https://github.com/EtienneLescot/n8n-as-code/issues/630#issuecomment-7333501047)
- [microsoft/amplifier/345](https://github.com/microsoft/amplifier/issues/345#issuecomment-7333646331)
- [elementor/elementor/38144](https://github.com/elementor/elementor/issues/38144#issuecomment-7333718496)
- [microsoft/vscode/325618](https://github.com/microsoft/vscode/issues/325618#issuecomment-7333700403)
- [runtorque/torque/382](https://github.com/runtorque/torque/issues/382#issuecomment-7333664287)
- [makenotion/notion-mcp-server/250](https://github.com/makenotion/notion-mcp-server/issues/250#issuecomment-7333469026)
- [Netcracker/qubership-apihub/1150](https://github.com/Netcracker/qubership-apihub/issues/1150#issuecomment-7333682340)
- [Treevu-ai/cli-market-world/480](https://github.com/Treevu-ai/cli-market-world/issues/480#issuecomment-7333519638)
- [bradbrok/PinkyBot/558](https://github.com/bradbrok/PinkyBot/issues/558#issuecomment-7333538854)
