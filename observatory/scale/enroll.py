"""One-time adoption of same-day RugSnare results. No public catalog imports."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import signal
import zipfile

from previous import api, member, number, check, REPO, MIB

BRANCH = 'observatory/selection-900'
PATH = '.github/workflows/selection-900.yml'


def unpack(entry, get, directory):
    i = entry['shard']
    check(type(i) is int and 0 <= i < 30, 'unknown part')
    data = get(f"artifacts/{number(entry['id'])}/zip", True)
    check(len(data) == entry['size'] <= 60 * MIB and
          'sha256:' + hashlib.sha256(data).hexdigest() == entry['digest'], 'invalid artifact bytes')
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        check(len(z.infolist()) == 2, 'extra artifact entries')
        for prefix in ('batch', 'releases'):
            filename = f'{prefix}-{i}.json'
            content = member(z, filename, 100 * MIB)
            check(len(json.loads(content)) == 40, 'incomplete shard')
            with (directory / filename).open('xb') as f:
                f.write(content)


def restore(config, today, get=api, path=Path('parts')):
    check(config['day'] == today, 'do not reuse old qualification data')
    run_id = number(config['runId'])
    run = get(f'runs/{run_id}')
    check(run['id'] == run_id and run['event'] == 'push' and run['path'] == PATH and
          run['head_branch'] == BRANCH and run['status'] == 'completed' and run['conclusion'] == 'success' and
          run['head_sha'] == config['commit'] and run['repository']['full_name'] == REPO and
          run['head_repository']['id'] == run['repository']['id'], 'unexpected qualification run')
    arts = get(f'runs/{run_id}/artifacts?per_page=100')
    pins = config['artifacts']
    check(arts['total_count'] == len(arts['artifacts']) == len(pins) == 30 and
          [a['shard'] for a in pins] == list(range(30)), 'incomplete qualification set')
    by_id = {a['id']: a for a in arts['artifacts']}
    for p in pins:
        a = by_id[p['id']]
        w = a['workflow_run']
        check(w['id'] == run_id and w['head_sha'] == config['commit'] and
              w['head_branch'] == BRANCH and w['repository_id'] == w['head_repository_id'] == run['repository']['id']
              and not a['expired'] and a['name'] == f"q-{p['shard']}" and
              a['digest'] == p['digest'] and a['size_in_bytes'] == p['size'], 'qualification pin')
    path.mkdir()
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(lambda p: unpack(p, get, path), pins))


if __name__ == '__main__':
    signal.alarm(360)
    check(not Path('previous/latest.json').exists(), 'already enrolled')
    manifest = json.loads(Path(__file__).with_name('enrollment.json').read_bytes())
    restore(manifest, datetime.now(timezone.utc).date().isoformat())
