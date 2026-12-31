"""Resolve a PyPI project in a clean volume. Never load the installed modules."""
import hashlib
import json
from importlib.metadata import PathDistribution
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path('/bundle')
SITE = ROOT / 'site'
REPORT = Path('/tmp/report.json')
ENV = {'HOME': '/tmp', 'TMPDIR': '/tmp', 'PATH': '/usr/local/bin:/usr/bin:/bin'}


def check(condition):
    if not condition:
        raise ValueError('Rejected')


def normalize(name):
    return re.sub('[-_.]+', '-', name).lower()


def pip_evidence(items, installed):
    """Match the pip report to the installed dist-info inventory, without importing it."""
    try:
        check(isinstance(items, list) and 1 <= len(items) <= 5000)
        rows = []
        for obj in items:
            meta = obj['metadata']
            name, version = normalize(meta['name']), meta['version']
            check(re.fullmatch(r'[a-z0-9][a-z0-9-]{0,199}', name))
            check(re.fullmatch(r'[0-9][a-zA-Z0-9.!+_-]{0,127}', version))
            digest = obj['download_info']['archive_info'].get('hashes', {}).get('sha256')
            check(digest is None or re.fullmatch('[a-f0-9]{64}', digest))
            rows.append((name, version, digest))
        rows.sort(key=lambda row: row[0])
        versions = [x[:2] for x in rows]
        check(len({x[0] for x in rows}) == len(rows))
        check(sorted((normalize(n), v) for n, v in installed) == versions)
        def stamp(label, data):
            body = json.dumps(['pip-v1', label, data], separators=(',', ':'))
            return hashlib.sha256(body.encode('ascii')).hexdigest()
        return dict(kind='pip-v1', count=len(rows), versionSet=stamp('versions', versions),
                    distributionSet=stamp('files', rows) if all(r[2] for r in rows) else None)
    except Exception:
        return None


def installed_evidence(items):
    try:
        installed = []
        for directory in SITE.glob('*.dist-info'):
            file = directory / 'METADATA'
            check(file.resolve(strict=True) == file and file.is_file() and file.stat().st_size <= 2 * 1024**2)
            dist = PathDistribution(directory)
            metadata = dist.metadata
            check(len(metadata.get_all('Name', [])) == len(metadata.get_all('Version', [])) == 1)
            installed.append((metadata['Name'], metadata['Version']))
            check(len(installed) <= 5000)
        return pip_evidence(items, installed)
    except Exception:
        return None


def resolve(name, alias):
    check(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,127}', alias))
    check(REPORT.is_file() and REPORT.stat().st_size <= 64 * 1024**2)
    items = json.loads(REPORT.read_bytes())['install']
    for item in items:
        url = urlsplit(item['download_info']['url'])
        check(url.scheme == 'https' and url.netloc == 'files.pythonhosted.org')
        check(url.path.endswith('.whl') and not item.get('is_direct'))
    target, = [r for r in items if r['requested']]
    metadata = target['metadata']
    check(normalize(metadata['name']) == normalize(name))
    version = metadata['version']
    check(re.fullmatch(r'[0-9][a-zA-Z0-9.!+_-]{0,127}', version))
    check(SITE.resolve(strict=True) == SITE)
    providers = []
    for directory in SITE.glob('*.dist-info'):
        check(directory.resolve(strict=True) == directory)
        for file in ('entry_points.txt', 'METADATA'):
            p = directory / file
            if p.exists():
                check(p.resolve(strict=True) == p and p.is_file())
        dist = PathDistribution(directory)
        for ep in dist.entry_points:
            if ep.group in ('console_scripts', 'gui_scripts') and ep.name == alias:
                providers.append((normalize(dist.metadata['Name']), dist.version, ep.group, ep.value))
    # JobSpy publishes a wrapper and its exact-version dependency with
    # identical console entry points. Do not accept conflicting commands.
    if name == 'mcp-jobspy' and alias == name and len(providers) == 2:
        check({p[0] for p in providers} == {'mcp-jobspy', 'python-jobspy'})
        check(all(p[2:] == ('console_scripts', 'jobspy.mcp:main') for p in providers))
        providers = [p for p in providers if p[0] == name]
    check([p[:3] for p in providers] == [(normalize(name), version, 'console_scripts')])
    entry = SITE / 'bin' / alias
    check(entry.resolve(strict=True) == entry and entry.is_file())
    with entry.open('rb') as f:
        check(re.fullmatch(rb'#![^\r\n]*python[0-9.]*', f.readline(256).rstrip()))
    result = {'version': version, 'entry': str(entry)}
    # Optional A042 pilot. Do not retain the report, names, URLs or package paths.
    if name == 'awslabs.iam-mcp-server':
        origin = installed_evidence(items)
        if origin is not None:
            result['origin'] = origin
    return result


def main():
    status = 11
    try:
        _, name, alias = sys.argv
        check(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,199}', name))
        check(ROOT.resolve(strict=True) == ROOT and not any(ROOT.iterdir()))
        target = 'edgartools[ai]' if (name, alias) == ('edgartools', 'edgartools-mcp') else name
        subprocess.run([sys.executable, '-I', '-m', 'pip', '--isolated', '--disable-pip-version-check',
                        '--no-input', '--no-cache-dir', 'install', '--index-url', 'https://pypi.org/simple',
                        '--only-binary=:all:', '--ignore-installed', '--no-compile', '--retries', '1',
                        '--timeout', '25', '--target', str(SITE), '--report', str(REPORT), '--', target],
                       cwd=ROOT, env=ENV, check=True, timeout=180, stdin=subprocess.DEVNULL,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        status = 12
        print(json.dumps(resolve(name, alias), separators=(',', ':')))
        return 0
    except Exception:
        return status


if __name__ == '__main__':
    sys.exit(main())
