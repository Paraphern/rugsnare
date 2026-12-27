"""Independent daily public release metadata. No binaries, MCP sessions or credentials."""
import base64
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.client import HTTPSConnection
import json
from pathlib import Path
import re
import signal
import sys
import threading
import time
from urllib.parse import quote

if __name__ == '__main__':
    sys.dont_write_bytecode = True
from go_fetch import MAX_FILE, TARGETS, sha256


MEMBERS = Path(__file__).with_name('members.json')
HOSTS = {'registry.npmjs.org', 'pypi.org', 'api.github.com', 'releases.hashicorp.com'}
LIMIT = 8 * 1024**2
SHA = r'[0-9a-f]{64}'
VERSION = r'[0-9][A-Za-z0-9.+_-]{0,127}'
LOCK = threading.Lock()
PAUSED = set()


def check(value):
    if not value:
        raise ValueError('invalid release metadata')


def read(host, path):
    check(host in HOSTS and path.startswith('/') and not path.startswith('//'))
    for attempt in range(2):
        with LOCK:
            check(host not in PAUSED)
        conn = HTTPSConnection(host, timeout=8)
        try:
            conn.request('GET', path, headers={'User-Agent': 'RugSnare-release-observer',
                                               'Accept-Encoding': 'identity'})
            with conn.getresponse() as response:
                if response.status == 429 or (response.status == 403 and
                                              response.getheader('X-RateLimit-Remaining') == '0'):
                    with LOCK:
                        PAUSED.add(host)
                    raise ValueError('rate limit')
                if (not attempt and response.status in (502, 503, 504)
                        and not response.getheader('Retry-After')):
                    time.sleep(1)
                    continue
                check(response.status == 200)
                size = response.getheader('Content-Length')
                check(size is None or 0 < int(size) <= LIMIT)
                body = response.read(LIMIT + 1)
                check(0 < len(body) <= LIMIT and (size is None or int(size) == len(body)))
                return body
        finally:
            conn.close()


def npm(name, get):
    check(re.fullmatch(r'(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*', name))
    data = json.loads(get('registry.npmjs.org', '/' + quote(name, safe='@') + '/latest'))
    check(data['name'] == name)
    sri = data['dist']['integrity']
    check(re.fullmatch(r'sha(256|384|512)-[A-Za-z0-9+/]{40,88}={0,2}', sri))
    alg, value = sri.split('-')
    digest = base64.b64decode(value, validate=True)
    check(len(digest) * 8 == int(alg[3:]))
    return data['version'], [alg + ':' + digest.hex()]


def pypi(name, get):
    check(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*', name))
    normalized = re.sub(r'[-_.]+', '-', name.lower())
    data = json.loads(get('pypi.org', '/pypi/' + normalized + '/json'))
    check(re.sub(r'[-_.]+', '-', data['info']['name'].lower()) == normalized)
    # Project-level 'urls' contains only info.version, never include older releases.
    files = data['urls']
    check(isinstance(files, list) and 0 < len(files) <= 1024)
    hashes = []
    for item in files:
        if item['packagetype'] in ('bdist_wheel', 'sdist'):
            digest = item['digests']['sha256']
            check(re.fullmatch(SHA, digest))
            hashes.append('sha256:' + digest)
    check(hashes)
    return data['info']['version'], hashes


def go(row, get):
    # Same official sources and Linux/amd64 asset selection as go_fetch. Never fetch the archive.
    repo, name = TARGETS[row['id']]
    check(row['name'] == 'github.com/' + repo)
    data = json.loads(get('api.github.com', f'/repos/{repo}/releases/latest'))
    check(data['draft'] is False and data['prerelease'] is False)
    tag = data['tag_name']
    check(re.fullmatch(r'v[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}', tag))
    version = tag[1:]
    if row['id'] == 'A090':
        root = f'/{name}/{version}/{name}_{version}'
        sums = get('releases.hashicorp.com', root + '_SHA256SUMS').decode('ascii')
        filename = f'{name}_{version}_linux_amd64.zip'
        digest, = re.findall(r'^([0-9a-fA-F]{64})[ \t]+\*?' + re.escape(filename) + r'\r?$',
                             sums, re.M)
        return version, ['sha256:' + digest.lower()]
    filename = name + '_Linux_x86_64.tar.gz'
    asset, = [a for a in data['assets'] if a['name'] == filename]
    check(asset['state'] == 'uploaded' and type(asset['size']) is int and
          0 < asset['size'] <= MAX_FILE and re.fullmatch('sha256:' + SHA, asset['digest']))
    check(asset['browser_download_url'] == f'https://github.com/{repo}/releases/download/{tag}/{filename}')
    return version, [asset['digest']]


def observe(row, get=read):
    source = row['kind']
    result = {'id': row['id'], 'source': source}
    try:
        version, hashes = (go(row, get) if source == 'go' else
                           {'npm': npm, 'pypi': pypi}[source](row['name'], get))
        check(re.fullmatch(VERSION, version))
        # Same version and changed distribution set remain distinguishable.
        data = json.dumps(sorted(hashes), separators=(',', ':')).encode('ascii')
        result.update(status='ok', version=version, fingerprint=sha256(data))
    except Exception:
        result.update(status='error', reason='metadata_unavailable')
    result['at'] = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    return result


def shard(index):
    check(type(index) is int and 0 <= index < 8)
    rows = json.loads(MEMBERS.read_bytes())
    check([r['id'] for r in rows] == ['R001' if i == 75 else f'A{i:03}' for i in range(1, 101)])
    check(Counter(r['kind'] for r in rows) == {'npm': 74, 'pypi': 21, 'go': 3, 'https': 2})
    return [r for r in rows[index::8] if r['kind'] != 'https']


def collect(index, directory=Path('out'), get=read):
    rows = shard(index)
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda row: observe(row, get), rows))
    directory.mkdir(exist_ok=True)
    check(directory.is_dir() and not directory.is_symlink())
    with (directory / f'releases-{index}.json').open('x', encoding='ascii') as f:
        json.dump(results, f, separators=(',', ':'))
        f.write('\n')


if __name__ == '__main__':
    signal.alarm(180)
    try:
        check(len(sys.argv) == 2 and re.fullmatch('[0-7]', sys.argv[1]))
        collect(int(sys.argv[1]))
    except Exception:
        sys.exit('Release metadata collection failed.')
