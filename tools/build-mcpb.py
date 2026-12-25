"""Build a reproducible desktop extension from the shipping MCP server."""
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
bundle = root / "smithery"
version = json.loads((root / "product/package.json").read_text())["version"]
files = {"icon.png": (bundle / "icon.png").read_bytes()}
for name in ("package.json", "manifest.json"):
    metadata = json.loads((bundle / name).read_text(encoding="utf-8"))
    metadata["version"] = version
    files[name] = (json.dumps(metadata, indent=2, ensure_ascii=False) + "\n").encode()

for name in ("mcp-server.js", "pins.js", "hash.js", "version.js", "jsonfile.js", "description-review.js", "schema-equivalence.js"):
    files["server/" + name] = (root / "product/src" / name).read_bytes()

output = root / "site/download" / f"rugsnare-{version}.mcpb"
with NamedTemporaryFile(dir=output.parent, delete=False) as temporary:
    temp = Path(temporary.name)
try:
    with ZipFile(temp, "w") as archive:
        for name, data in sorted(files.items()):
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED)
    with ZipFile(temp) as archive:
        if archive.testzip() is not None:
            raise ValueError("Invalid ZIP member")
    os.chmod(temp, 0o644)
    os.replace(temp, output)
finally:
    temp.unlink(missing_ok=True)
print(output)
