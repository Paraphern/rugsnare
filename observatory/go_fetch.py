"""Download a fixed Go project's published Linux amd64 release without running it."""
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import stat
import sys
import tarfile
import urllib.parse
import urllib.request
import zipfile


TARGETS = {
    'A034': ('github/github-mcp-server', 'github-mcp-server'),
    'A061': ('grafana/mcp-grafana', 'mcp-grafana'),
    'A090': ('hashicorp/terraform-mcp-server', 'terraform-mcp-server'),
}
ALLOWED = {
    'api.github.com', 'github.com', 'objects.githubusercontent.com',
    'release-assets.githubusercontent.com', 'releases.hashicorp.com',
}
MAX_FILE = 64 * 1024**2
MAX_EXPANDED = 160 * 1024**2


class InvalidRelease(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise InvalidRelease(reason)


def check_url(url):
    u = urllib.parse.urlsplit(url)
    require(u.scheme == 'https' and u.netloc in ALLOWED and not u.fragment, 'unexpected origin')


class Redirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, limit):
    check_url(url)
    request = urllib.request.Request(url, headers={'User-Agent': 'RugSnare-catalog-collector'})
    opener = urllib.request.build_opener(Redirects)
    with opener.open(request, timeout=30) as response:
        check_url(response.geturl())
        require(response.status == 200, 'release unavailable')
        size = response.headers.get('Content-Length')
        if size is not None:
            require(0 < int(size) <= limit, 'invalid size')
        body = response.read(limit + 1)
        require(0 < len(body) <= limit, 'size limit')
        require(size is None or int(size) == len(body), 'truncated transfer')
        return body


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def verified_archive(member, read):
    require(member in TARGETS, 'unknown member')
    repo, name = TARGETS[member]
    release = json.loads(read(f'https://api.github.com/repos/{repo}/releases/latest', 4 * 1024**2))
    tag = release['tag_name']
    require(re.fullmatch(r'v[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}', tag), 'version format')
    require(release['draft'] is False and release['prerelease'] is False, 'unpublished release')
    version = tag[1:]
    if member == 'A090':
        # HashiCorp distributes these binaries from its official release site.
        root = f'https://releases.hashicorp.com/{name}/{version}/'
        file = f'{name}_{version}_linux_amd64.zip'
        checks = read(root + f'{name}_{version}_SHA256SUMS', 1024**2).decode('ascii')
        matches = re.findall(r'^([0-9a-fA-F]{64})[ \t]+\*?' + re.escape(file) + r'\r?$', checks, re.M)
        require(len(matches) == 1, 'missing or ambiguous checksum')
        url, digest = root + file, matches[0].lower()
        size = None
    else:
        file = name + '_Linux_x86_64.tar.gz'
        assets = [x for x in release['assets'] if x['name'] == file]
        require(len(assets) == 1, 'missing or ambiguous asset')
        asset = assets[0]
        url = f'https://github.com/{repo}/releases/download/{tag}/{file}'
        require(asset['browser_download_url'] == url, 'asset origin')
        require(asset['state'] == 'uploaded', 'incomplete asset')
        require(re.fullmatch(r'sha256:[a-f0-9]{64}', asset['digest'] or ''), 'missing digest')
        digest, size = asset['digest'][7:], asset['size']
        require(type(size) is int and 0 < size <= MAX_FILE, 'asset size')
    data = read(url, MAX_FILE)
    require(size is None or len(data) == size, 'asset size mismatch')
    require(sha256(data) == digest, 'checksum mismatch')
    return version, name, data


def unzip(data, name):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        items = archive.infolist()
        require(len(items) <= 64 and sum(x.file_size for x in items) <= MAX_EXPANDED, 'zip limits')
        matches = [x for x in items if x.filename in (name, './' + name)]
        require(len(matches) == 1, 'missing or duplicate zip entry')
        item = matches[0]
        require(stat.S_IFMT(item.external_attr >> 16) in (0, stat.S_IFREG), 'zip entry type')
        require(item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED), 'zip compression')
        with archive.open(item) as src:
            binary = src.read(MAX_EXPANDED + 1)
        require(len(binary) == item.file_size, 'zip entry length')
        return binary


def untar(data, name):
    # Bound expanded bytes before parsing archive headers. No paths are extracted.
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as archive:
        unpacked = archive.read(MAX_EXPANDED + 1)
    require(len(unpacked) <= MAX_EXPANDED, 'tar limit')
    with tarfile.open(fileobj=io.BytesIO(unpacked), mode='r:') as archive:
        binary = None
        for n, item in enumerate(archive):
            require(n < 64, 'too many tar entries')
            if item.name not in (name, './' + name):
                continue
            require(binary is None and item.type in (tarfile.REGTYPE, tarfile.AREGTYPE)
                    and not item.issparse(), 'duplicate or non-regular binary')
            require(0 < item.size <= MAX_EXPANDED, 'tar entry length')
            with archive.extractfile(item) as src:
                binary = src.read(MAX_EXPANDED + 1)
            require(len(binary) == item.size, 'truncated tar entry')
        require(binary is not None, 'missing binary')
        return binary


def prepare(member, directory, read=fetch):
    require(directory.is_dir() and not directory.is_symlink() and not any(directory.iterdir()),
            'bundle must be empty')
    version, name, data = verified_archive(member, read)
    binary = (unzip if member == 'A090' else untar)(data, name)
    require(len(binary) >= 64 and binary[:6] == b'\x7fELF\x02\x01'
            and binary[18:20] == b'\x3e\x00', 'not an amd64 ELF')
    path = directory / 'entry'
    with path.open('xb') as f:
        f.write(binary)
    path.chmod(0o755)
    with (directory / 'version.txt').open('x', encoding='ascii') as f:
        f.write(version + '\n')


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2, 'expected one member ID')
        prepare(sys.argv[1], Path('/bundle'))
    except InvalidRelease as e:
        sys.exit(f'Release validation failed: {e}')
    except Exception as e:
        sys.exit(f'Release unavailable or malformed: {type(e).__name__}')
