"""Read the independent, same-UTC-day direct-100 artifact for a combined report."""
from datetime import datetime, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import zipfile

if __package__:
    from .previous import REPO, EVENTS, MIB, api, check, member, number
else:
    from previous import REPO, EVENTS, MIB, api, check, member, number

WORKFLOW = '.github/workflows/direct-100.yml'
NAME = 'rugsnare-direct-100'
STUDY = Path(__file__).resolve().parents[1] / 'study.mjs'
FORMATS = {'latest': 'rugsnare.direct/1', 'report': 'rugsnare.direct-report/1',
           'controls': 'rugsnare.controls/1', 'study': 'rugsnare.study/1'}


def latest_run(repo_id, get):
    for page in range(1, 11):
        result = get('workflows/direct-100.yml/runs?branch=main&status=success'
                     f'&per_page=100&page={page}')
        rows, total = result['workflow_runs'], result['total_count']
        check(isinstance(rows, list) and type(total) is int and total >= 0 and
              len(rows) == min(100, total - 100 * (page - 1)), 'incomplete run list')
        trusted = [r for r in rows if r['path'] == WORKFLOW and r['head_branch'] == 'main'
                   and r['event'] in EVENTS and r['status'] == 'completed'
                   and r['conclusion'] == 'success' and
                   all(r[k] and r[k]['full_name'] == REPO and r[k]['id'] == repo_id
                       for k in ('repository', 'head_repository'))]
        if trusted:
            run = max(trusted, key=lambda x: number(x['id']))
            check(re.fullmatch('[a-f0-9]{40}', run['head_sha']), 'head SHA')
            return run
        if total <= 100 * page:
            break
    raise ValueError('no trusted direct-100 run')


def download(run, get):
    result = get(f"runs/{number(run['id'])}/artifacts?name={NAME}&per_page=100")
    check(result['total_count'] == 1 and len(result['artifacts']) == 1, 'missing or ambiguous core')
    art = result['artifacts'][0]
    meta = art['workflow_run']
    check(art['name'] == NAME and art['expired'] is False and
          meta['id'] == run['id'] and meta['head_branch'] == 'main' and
          meta['head_sha'] == run['head_sha'] and
          meta['head_repository_id'] == meta['repository_id'] == run['repository']['id'],
          'core provenance')
    size = number(art['size_in_bytes'])
    check(size <= 64 * MIB, 'oversize core artifact')
    data = get(f"artifacts/{number(art['id'])}/zip", True)
    check(len(data) == size and 'sha256:' + hashlib.sha256(data).hexdigest() == art['digest'],
          'core artifact checksum')
    return art, data


def validate(stage, day):
    def read(key):
        obj = json.loads((stage / (key + '.json')).read_text(encoding='utf-8'))
        check(obj['format'] == FORMATS[key] and obj['day'] == day, 'wrong format or UTC day')
        return obj

    state, report, controls = map(read, ('latest', 'report', 'controls'))
    digest = state.pop('digest')
    # direct/1 has ASCII keys and integer counters. Match history.mjs canonical order.
    encoded = json.dumps(state, sort_keys=True, ensure_ascii=False, allow_nan=False,
                         separators=(',', ':')).encode()
    check(digest == hashlib.sha256(encoded).hexdigest() == report['digest'] == controls['digest'],
          'core state checksum')
    summary, restarts = report['summary'], controls['summary']
    check(summary['day'] == restarts['day'] == day and restarts['digest'] == digest and
          summary['attempted'] == len(report['rows']) == len(state['members']) == 100 and
          restarts['total'] == len(controls['rows']) == 98 and
          {r['id'] for r in report['rows']} == set(state['members']) and
          all(summary[k] == v for k, v in state['summary'].items()), 'core counts')

    # The first deployment had no study.json. Reproduce it from the verified
    # inputs with the repository's own study code, also checking newer bundles.
    generated = subprocess.run(['node', str(STUDY), str(stage)], env={'PATH': os.environ['PATH']},
                               stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, timeout=60, check=True).stdout
    path = stage / 'study.json'
    source = 'artifact' if path.exists() else 'recomputed'
    if source == 'recomputed':
        path.write_bytes(generated)
    study = read('study')
    totals = study['totals']
    check(study == json.loads(generated) and study['digest'] == digest and
          totals['available'] == summary['ok'] and totals['attemptOk'] == summary['runOk'] and
          totals['comparable'] == summary['comparable'] and totals['drift'] == summary['drift'] and
          totals['restartPairs'] == restarts['matched'] and totals['unstable'] == restarts['unstable'],
          'inconsistent core study')
    return digest, source


def restore(env, get=api, directory=Path('core'), day=None):
    check(env['GITHUB_REPOSITORY'] == REPO and env['GITHUB_REF'] == 'refs/heads/main',
          'unexpected workflow context')
    check(not directory.is_symlink() and not directory.exists(), 'unclean core directory')
    run = latest_run(number(int(env['GITHUB_REPOSITORY_ID'])), get)
    art, data = download(run, get)
    day = day or datetime.now(timezone.utc).date().isoformat()
    # Do not publish a partial core/ on errors. No writes to the 900-member series.
    with tempfile.TemporaryDirectory(dir=directory.parent) as tmp:
        stage = Path(tmp)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            check(len(archive.infolist()) <= 1024, 'too many entries')
            for key in FORMATS:
                name = key + '.json'
                if key == 'study' and name not in archive.namelist():
                    continue
                (stage / name).write_bytes(member(archive, name, (64 if key == 'latest' else 16) * MIB))
        digest, source = validate(stage, day)
        provenance = dict(repository=REPO, workflow=WORKFLOW, runId=run['id'], headSha=run['head_sha'],
                          artifactId=art['id'], artifactDigest=art['digest'], day=day,
                          digest=digest, studySource=source)
        (stage / 'provenance.json').write_text(json.dumps(provenance) + '\n', encoding='utf-8')
        stage.rename(directory)
    print(f"Verified direct-100 run {run['id']} for {day} UTC.")


if __name__ == '__main__':
    signal.alarm(180)
    try:
        restore(os.environ)
    except Exception as e:
        sys.exit(f'No verified same-day direct-100 core ({type(e).__name__}).')
