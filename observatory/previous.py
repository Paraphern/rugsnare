"""Restore a single validated state from a prior successful direct-100 run."""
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
WORKFLOW = '.github/workflows/direct-100.yml'
PILOT = 'observatory/direct-100'
PILOT_SHA = 'd02bddeadfa4c268dcabfc4abd8ee7c93d452f4a'
NAME = 'rugsnare-direct-100'
LIMIT = 64 * 1024**2
EVENTS = {'main': {'schedule', 'workflow_dispatch', 'push'}, PILOT: {'push'}}


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def number(n):
    check(type(n) is int and n > 0, 'invalid ID')
    return n


def api(path, binary=False):
    """GET only. Stream at most limit + 1 bytes, never log responses or headers."""
    cmd = ['gh', 'api', '--hostname', 'github.com', '--method', 'GET',
           f'/repos/{REPO}/actions/{path}']
    limit = LIMIT if binary else 8 * 1024**2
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


def trusted(run, branch, repo_id):
    return (run['path'] == WORKFLOW and run['head_branch'] == branch and
            run['event'] in EVENTS[branch] and
            all(run[key] and run[key]['full_name'] == REPO and run[key]['id'] == repo_id
                for key in ('repository', 'head_repository')))


def find_prior(current, branch, get):
    wid = number(current['workflow_id'])
    for page in range(1, 11):
        result = get(f'workflows/{wid}/runs?branch={branch}&status=success&per_page=100&page={page}')
        rows, total = result['workflow_runs'], result['total_count']
        check(isinstance(rows, list) and type(total) is int and total >= 0 and
              len(rows) == min(100, total - 100 * (page - 1)), 'incomplete run list')
        candidates = [r for r in rows if number(r['id']) < current['id'] and
                      r['workflow_id'] == wid and r['status'] == 'completed' and
                      r['conclusion'] == 'success' and trusted(r, branch, current['repository']['id'])]
        if candidates:
            return max(candidates, key=lambda x: x['id'])
        if total <= 100 * page:
            return None
    raise ValueError('incomplete run search')


def download(run, get):
    result = get(f"runs/{number(run['id'])}/artifacts?name={NAME}&per_page=100")
    check(result['total_count'] == 1 and len(result['artifacts']) == 1, 'missing or ambiguous state')
    art = result['artifacts'][0]
    check(art['name'] == NAME and art['expired'] is False, 'expired or wrong artifact')
    meta = art['workflow_run']
    check(meta['id'] == run['id'] and meta['head_branch'] == run['head_branch'] and
          meta['head_sha'] == run['head_sha'] and
          meta['head_repository_id'] == meta['repository_id'] == run['repository']['id'],
          'artifact provenance')
    size = number(art['size_in_bytes'])
    check(size <= LIMIT, 'oversize artifact')
    data = get(f"artifacts/{number(art['id'])}/zip", True)
    check(len(data) == size and 'sha256:' + hashlib.sha256(data).hexdigest() == art['digest'],
          'artifact checksum')
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        matches = [z for z in entries if z.filename == 'latest.json']
        check(len(entries) <= 1024 and len(matches) == 1, 'missing or duplicate latest.json')
        item = matches[0]
        check(0 < item.file_size <= LIMIT and
              stat.S_IFMT(item.external_attr >> 16) in (0, stat.S_IFREG) and
              item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
              'invalid state entry')
        with archive.open(item) as f:
            state = f.read(LIMIT + 1)
        check(len(state) == item.file_size, 'truncated state')
        extra = [z for z in entries if z.filename == 'series.jsonl']
        check(len(extra) <= 1, 'duplicate series')
        series = None
        if extra:
            entry = extra[0]
            check(0 < entry.file_size <= LIMIT and
                  stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG) and
                  entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
                  'invalid series entry')
            with archive.open(entry) as f:
                series = f.read(LIMIT + 1)
            check(len(series) == entry.file_size, 'truncated series')
    # The aggregator validates the schema, internal digest, chronology and all 100 rows.
    check(json.loads(state.decode('utf-8'))['format'] == 'rugsnare.direct/1', 'state format')
    return state, series


def restore(env, get=api, directory=Path('previous')):
    ref = env['GITHUB_REF']
    branch = ref.removeprefix('refs/heads/')
    check(env['GITHUB_REPOSITORY'] == REPO and ref == 'refs/heads/' + branch and
          branch in EVENTS, 'unexpected workflow context')
    run_id = number(int(env['GITHUB_RUN_ID']))
    current = get(f'runs/{run_id}')
    check(current['id'] == run_id and trusted(current, branch, number(current['repository']['id'])),
          'untrusted current run')
    directory.mkdir(exist_ok=True)
    check(not directory.is_symlink() and not any(directory.iterdir()), 'unclean destination')
    run = find_prior(current, branch, get)
    if run is None and branch == 'main':
        run = find_prior(current, PILOT, get)
        check(run and run['head_sha'] == PILOT_SHA, 'missing or unexpected bootstrap')
    if run is None:
        print('No prior successful trusted run. Establishing initial state.')
        return
    state, series = download(run, get)
    with (directory / 'latest.json').open('xb') as f:
        f.write(state)
    if series is not None:
        with (directory / 'series.jsonl').open('xb') as f:
            f.write(series)
    print(f"Restored direct-100 state from run {run['id']}.")


if __name__ == '__main__':
    signal.alarm(180)
    try:
        restore(os.environ)
    except Exception as e:
        sys.exit(f'Cannot verify prior direct-100 state ({type(e).__name__}). Stopping.')
