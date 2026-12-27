"""Offline release adapter tests. Only synthetic, non-runnable bytes."""
import io
import json
from pathlib import Path
import tempfile
import tarfile
import unittest
import zipfile

from go_fetch import TARGETS, prepare, check_url, InvalidRelease, sha256


SAMPLE = b'\x7fELF\x02\x01' + bytes(12) + b'\x3e\x00' + bytes(44)


def fake(k, corrupt=False, bad=False, link=False):
    repo, name = TARGETS[k]
    buf = io.BytesIO()
    content = b'wrong' if bad else SAMPLE
    if k == 'A090':
        file = f'{name}_1.2.3_linux_amd64.zip'
        with zipfile.ZipFile(buf, mode='w') as z:
            z.writestr(name, content)
            z.writestr('LICENSE', 'data')
    else:
        file = f'{name}_Linux_x86_64.tar.gz'
        with tarfile.open(fileobj=buf, mode='w:gz') as z:
            entry = tarfile.TarInfo(name)
            if link:
                entry.type = tarfile.SYMTYPE
                entry.linkname = 'other'
            else:
                entry.size = len(content)
            z.addfile(entry, io.BytesIO(content))
            z.addfile(tarfile.TarInfo('README.md'))
    data = buf.getvalue()
    digest = '0'*64 if corrupt else sha256(data)
    assets = [dict(name=file, digest='sha256:' + digest, state='uploaded',
                   size=len(data), browser_download_url=f'https://github.com/{repo}/releases/download/v1.2.3/{file}')]
    def read(url, limit):
        check_url(url)
        if url.endswith('/releases/latest'):
            return json.dumps(dict(tag_name='v1.2.3', draft=False, prerelease=False, assets=assets)).encode()
        if url.endswith('_SHA256SUMS'):
            return f'{digest}  {file}\n'.encode()
        assert url.endswith(file) and len(data) <= limit
        return data
    return read


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = Path(d.name)

    def test_exact_outputs(self):
        for member in TARGETS:
            out = self.root / member
            out.mkdir()
            prepare(member, out, fake(member))
            self.assertEqual(sorted(p.name for p in out.iterdir()), ['entry','version.txt'])
            self.assertEqual((out/'entry').read_bytes(), SAMPLE)
            self.assertEqual((out/'entry').stat().st_mode & 0o777, 0o755)
            self.assertEqual((out/'version.txt').read_text(), '1.2.3\n')

    def test_bad_digest(self):
        for member in TARGETS:
            with self.assertRaisesRegex(InvalidRelease,'checksum'):
                prepare(member,self.root,fake(member,corrupt=True))
            self.assertFalse(any(self.root.iterdir()))

    def test_link(self):
        with self.assertRaisesRegex(InvalidRelease,'non-regular'):
            prepare('A061',self.root,fake('A061',link=True))

    def test_invalid_binary(self):
        with self.assertRaisesRegex(InvalidRelease,'ELF'):
            prepare('A090',self.root,fake('A090',bad=True))

    def test_origin(self):
        with self.assertRaisesRegex(InvalidRelease,'origin'):
            check_url('https://invalid.example/non-source')

    def test_unknown_member(self):
        with self.assertRaisesRegex(InvalidRelease,'unknown'):
            prepare('A001',self.root,fake('A034'))

    def test_nonempty(self):
        (self.root/'data').write_text('kept')
        with self.assertRaisesRegex(InvalidRelease,'empty'):
            prepare('A034',self.root,fake('A034'))
        self.assertEqual((self.root/'data').read_text(),'kept')


if __name__ == '__main__':
    unittest.main()
