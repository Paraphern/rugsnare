"""Resolve a PyPI project in a clean volume. Never load the installed modules."""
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
    return {'version': version, 'entry': str(entry)}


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
