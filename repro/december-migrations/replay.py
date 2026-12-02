"""Run each offline case with the supplied RugSnare executable."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

cli = Path(sys.argv[1]).resolve()
cases = json.loads(Path(__file__).with_name('cases.json').read_text())
for name, case in cases.items():
    with tempfile.TemporaryDirectory() as root:
        paths = []
        for field in ('before', 'after', 'examples'):
            if field in case:
                path = Path(root) / (field + '.json')
                path.write_text(json.dumps(case[field]))
                paths.append(str(path))
        args = ['impact'] if 'examples' in case else ['impact', 'migrations']
        result = subprocess.run([cli, *args, *paths], capture_output=True, text=True)
        if result.returncode not in (0, 1, 2) or not result.stdout:
            raise RuntimeError(result.stderr)
        print(json.dumps({'case': name, 'exit': result.returncode, 'result': json.loads(result.stdout)}))
