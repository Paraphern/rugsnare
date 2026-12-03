#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
plugin=plugins/openai-rugsnare
npx --yes esbuild@0.25.12 scripts/openai/compare.mjs --platform=node --format=esm --target=node18 --bundle --outfile="$plugin/skills/rugsnare/scripts/compare.mjs"
python3 - "$plugin" "${1:-rugsnare-openai.zip}" <<'PY'
import sys
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
root = Path(sys.argv[1])
with ZipFile(sys.argv[2], 'w') as archive:
    for path in sorted(root.rglob('*')):
        if path.is_file():
            info = ZipInfo(path.relative_to(root).as_posix())
            info.external_attr = 0o100644 << 16
            archive.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)
PY
