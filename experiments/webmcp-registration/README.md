# WebMCP catalog registration check

[swissspidy raised the missing output field](https://github.com/GoogleChromeLabs/webmcp-common-tools/issues/5). This offline measurement uses [RugSnare](https://github.com/Paraphern/rugsnare) 1.8.0 (`pinTool` and `compareTools`) and the project's real catalog and registration helper. Prepared with OpenAI Codex. The receiver is a stub. No browser, remote service, tool invocation or browser compatibility claim.

From this branch's root with Node 24 (tested on 24.24.0), use a fresh checkout. No package install is needed.

```sh
git clone https://github.com/GoogleChromeLabs/webmcp-common-tools.git ../webmcp-check
git -C ../webmcp-check checkout --detach 0f528d42a6c7559593ad89b5100bfd01116b7508
node experiments/webmcp-registration/check.mjs ../webmcp-check
(cd ../webmcp-check && npm run check)
```

The project's unmodified check passed 76/76 tests. Each domain has separate in-memory pins. The script compares the descriptors handed to the receiver, excluding the callback, with that domain's source tools. It counts presence of the nested block separately. That count is a shape check only.

| Registration projection | Flat output schema missing | Nested naturalLanguageProperties present |
| --- | ---: | ---: |
| Original | 167/167 | 0/167 |
| Local control adding only outputSchema to REGISTER_KEYS | 0/167 | 0/167 |

In both runs, copying each original output schema back onto the flat descriptor left 167/167 unchanged. Mutating one output schema per domain then produced exactly one difference in each of 18 domains. To repeat the second row, add only `'outputSchema'` after `'inputSchema'` in the scratch checkout's [allowlist](https://github.com/GoogleChromeLabs/webmcp-common-tools/blob/0f528d42a6c7559593ad89b5100bfd01116b7508/runtime/register.js#L35) and rerun the script. The existing [exact key test](https://github.com/GoogleChromeLabs/webmcp-common-tools/blob/0f528d42a6c7559593ad89b5100bfd01116b7508/test/runtime.test.mjs#L47-L54) then fails on the additional key.

The [documented modelContext projection](https://github.com/GoogleChromeLabs/webmcp-common-tools/blob/0f528d42a6c7559593ad89b5100bfd01116b7508/README.md#L128) deliberately omits this field. In the [ToolManager draft](https://github.com/webmachinelearning/webmcp/blob/66f20ac5360da4c46764437823fc7b7552aba109/index.bs#L1105-L1119), the naturalLanguageProperties block is optional and outputSchema is required inside it when supplied. Adding a flat key alone cannot populate that block. After a change, rerun against the revised checkout and check the shape intended for each API.
