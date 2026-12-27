"""Fetch public registry release metadata only, outside the package containers."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
import signal
ROOT = Path(__file__).resolve().parent
sys.path.append(str(ROOT.parent))
from releases import observe


def shard(i):
    assert 0 <= i < 30
    rows = sum((json.loads((ROOT / f'members-{k}.json').read_bytes()) for k in range(6)), [])
    return [dict(r, id=r['sample']) for r in rows[i::30]]


if __name__ == '__main__':
    signal.alarm(300)
    index = int(sys.argv[1])
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(observe, shard(index)))
    Path('out').mkdir(exist_ok=True)
    Path(f'out/releases-{index}.json').write_text(json.dumps(results, separators=(',', ':')) + '\n')
