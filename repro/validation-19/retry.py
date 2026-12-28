"""One additional fresh trial per missing Codex slot after two startup exclusions."""
from collections import defaultdict
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import os


def retry(folder):
    base = folder.resolve() / 'snapshot/repro/client-matrix'
    runner = runpy.run_path(str(base / 'codex.py'))
    binary = str(Path('node_modules/.bin/codex').absolute())
    with tempfile.TemporaryDirectory() as home:
        version = subprocess.check_output([binary, '--version'], env={
            'HOME': home, 'CODEX_HOME': home, 'PATH': os.environ['PATH']}, text=True).strip().split()[-1]
    if version != '0.164.0':
        raise ValueError('Codex version changed')
    for route in ['direct', 'proxy']:
        path = folder / route / 'codex.jsonl'
        groups = defaultdict(list)
        for line in path.read_text().splitlines():
            row = json.loads(line)
            groups[row['case'], row['method'], row['trial']].append(row)
        bridge = base / ('observed.mjs' if route == 'proxy' else 'bridge.mjs')
        args = SimpleNamespace(bridge=bridge, version=version, codex=binary)
        for slot, attempts in sorted(groups.items()):
            if any(row['valid'] for row in attempts):
                continue
            if (len(attempts) != 2 or any('client-call' in r['trace'] or r['intent']
                                          or r['excluded'] != 'target-not-advertised' for r in attempts)):
                raise ValueError(f'Inspect unresolved trial {slot}')
            row = runner['run'](args, route, *slot, 3)
            with path.open('a') as stream:
                print(json.dumps(row, separators=(',', ':')), file=stream)
            print('Codex', route, slot, 'third attempt', row['valid'])


if __name__ == '__main__':
    retry(Path(sys.argv[1]))
