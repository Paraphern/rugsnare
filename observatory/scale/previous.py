"""Restore the last trusted direct-900 artifact. Never fall back to direct-100."""
import hashlib
import io
import json
import os
from pathlib import Path
import signal
import stat
import subprocess
import sys
import zipfile

REPO = 'Paraphern/rugsnare'
WORKFLOW = '.github/workflows/direct-900.yml'
EVENTS = {'schedule', 'workflow_dispatch', 'push'}
NAME = 'rugsnare-direct-900'
MIB = 1024**2
ARCHIVE_LIMIT = 120 * MIB
STATE_LIMIT = 170 * MIB
SERIES_LIMIT = 80 * MIB


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def number(n):
    check(type(n) is int and n > 0, 'invalid ID or size')
    return n


def api(path, binary=False):
    """Bound even a misreported download. Do not log bodies or credentials."""
    cmd = ['gh', 'api', '--hostname', 'github.com', '--method', 'GET',
           f'/repos/{REPO}/actions/{path}']
    limit = ARCHIVE_LIMIT if binary else 8 * MIB
    with subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL) as proc:
        try:
            data = proc.stdout.read(limit + 1)
            check(0 < len(data) <= limit, 'invalid API response length')
            check(proc.wait(timeout=15) == 0, 'GitHub API error')
        finally:
            if proc.poll() is None:
                proc.kill()
    return data if binary else json.loads(data)


def trusted(run, repo_id):
    return (run['path'] == WORKFLOW and run['head_branch'] == 'main' and
            run['event'] in EVENTS and
            all(run[key] and run[key]['full_name'] == REPO and run[key]['id'] == repo_id
                for key in ('repository', 'head_repository')))


def find_prior(current, get):
    wid = number(current['workflow_id'])
    for page in range(1, 11):
        result = get(f'workflows/{wid}/runs?branch=main&status=success&per_page=100&page={page}')
        rows, total = result['workflow_runs'], result['total_count']
        check(isinstance(rows, list) and type(total) is int and total >= 0 and
              len(rows) == min(100, total - 100 * (page - 1)), 'incomplete run list')
        candidates = [r for r in rows if r['workflow_id'] == wid and
                      r['status'] == 'completed' and r['conclusion'] == 'success' and
                      trusted(r, current['repository']['id'])]
        if candidates:
            newest = max(candidates, key=lambda x: number(x['id']))
            check(newest['id'] < current['id'], 'stale rerun')
            return newest
        if total <= 100 * page:
            return None
    raise ValueError('incomplete run search')


def member(archive, name, limit):
    entries = [z for z in archive.infolist() if z.filename == name]
    check(len(entries) == 1, f'missing or duplicate {name}')
    item = entries[0]
    check(item.orig_filename == name and 0 < item.file_size <= limit and
          stat.S_IFMT(item.external_attr >> 16) in (0, stat.S_IFREG) and
          item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
          f'invalid {name}')
    with archive.open(item) as f:
        data = f.read(limit + 1)
    check(len(data) == item.file_size, 'truncated entry')
    return data


def download(run, get):
    result = get(f"runs/{number(run['id'])}/artifacts?name={NAME}&per_page=100")
    check(result['total_count'] == 1 and len(result['artifacts']) == 1, 'missing or ambiguous state')
    art = result['artifacts'][0]
    check(art['name'] == NAME and art['expired'] is False, 'expired or wrong artifact')
    meta = art['workflow_run']
    check(meta['id'] == run['id'] and meta['head_branch'] == 'main' and
          meta['head_sha'] == run['head_sha'] and
          meta['head_repository_id'] == meta['repository_id'] == run['repository']['id'],
          'artifact provenance')
    size = number(art['size_in_bytes'])
    check(size <= ARCHIVE_LIMIT, 'oversize artifact')
    data = get(f"artifacts/{number(art['id'])}/zip", True)
    check(len(data) == size and 'sha256:' + hashlib.sha256(data).hexdigest() == art['digest'],
          'artifact checksum')
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        check(len(archive.infolist()) <= 1024, 'too many entries')
        state = member(archive, 'latest.json', STATE_LIMIT)
        series = member(archive, 'series.jsonl', SERIES_LIMIT)
    # The aggregator checks the schema, internal digest and chronology.
    check(isinstance(json.loads(state.decode('utf-8')), dict), 'invalid state')
    for line in io.BytesIO(series):
        check(isinstance(json.loads(line.decode('utf-8')), dict), 'invalid series')
    return state, series


def restore(env, get=api, directory=Path('previous')):
    check(env['GITHUB_REPOSITORY'] == REPO and env['GITHUB_REF'] == 'refs/heads/main',
          'unexpected workflow context')
    run_id = number(int(env['GITHUB_RUN_ID']))
    current = get(f'runs/{run_id}')
    check(current['id'] == run_id and trusted(current, number(current['repository']['id'])),
          'untrusted current run')
    directory.mkdir(exist_ok=True)
    check(not directory.is_symlink() and not any(directory.iterdir()), 'unclean destination')
    run = find_prior(current, get)
    if run is None:
        print('No prior successful trusted direct-900 run. Establishing initial state.')
        return
    state, series = download(run, get)
    with (directory / 'latest.json').open('xb') as f:
        f.write(state)
    with (directory / 'series.jsonl').open('xb') as f:
        f.write(series)
    print(f"Restored direct-900 state from run {run['id']}.")


if __name__ == '__main__':
    signal.alarm(240)
    try:
        restore(os.environ)
    except Exception as e:
        sys.exit(f'Cannot verify prior direct-900 state ({type(e).__name__}). Stopping.')
