# Discovery parity probe for geosp/mcp-service-kit #3

Run from this directory on the RugSnare 1.7.2 pilot branch with Python 3.12, uv and Node 24. Uses only discovery.py from the upstream commit. Inspect it before running. No provider or credentials required.

```sh
set -eu
d=$(mktemp -d)
uv venv --python 3.12 "$d/env"
uv pip install --python "$d/env/bin/python" fastmcp==4.2.9 mcp==2.3.0 pydantic==2.14.4
curl -fsSL https://raw.githubusercontent.com/geosp/mcp-service-kit/a90a076f83bff1ff1390afca984d27df0310e3fb/src/mcp_service_kit/discovery.py -o "$d/discovery.py"
echo "e778937a24f6e5837a14fd10d14d243a65112331d45614f071fd49c15b8316e3  $d/discovery.py" | sha256sum -c -
PYTHONPATH="$d" "$d/env/bin/python" capture.py > "$d/calls.json"
node check.mjs < "$d/calls.json"
```

Two in-process FastMCP fixtures share the same synthetic typed tool. The second uses the kit's exact-name transform. Node assertions compare name, input/output schemas, content, structuredContent and error flag. RugSnare checkResults uses the discovered target schema for both calls, then checks two offline mutations. Expected statuses in order are accepted, accepted, rejected (schema-mismatch), rejected (missing-structured-content).

The emitted nested schemas are inline. This leaves retained references, version ranges, resources, elicitation, transport serialization and full kit startup untested. This is a pilot API and requires the branch source. Generated with OpenAI Codex.
