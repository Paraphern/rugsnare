"""Synthetic release observations. Exercise all 98 names without registry access."""
import base64
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import unquote

import releases as r


def encoded(**kwargs):
    return json.dumps(kwargs).encode()


def registry(host, path):
    if host == 'registry.npmjs.org' and path.endswith('/latest'):
        pkg = unquote(path[1:-7])
        return encoded(name=pkg, version='2.3.4',
                       dist={'integrity': 'sha512-' + base64.b64encode(bytes(64)).decode()})
    if host == 'pypi.org' and path.endswith('/json'):
        return encoded(info={'name': path.split('/')[2], 'version': '2.3.4'},
                       urls=[{'packagetype': 'bdist_wheel', 'digests': {'sha256': 'c' * 64}}])
    if host == 'api.github.com' and path.endswith('/releases/latest'):
        repo = path[7:-16]
        filename = repo.split('/')[1] + '_Linux_x86_64.tar.gz'
        asset = dict(state='uploaded', name=filename, digest='sha256:' + 'd' * 64, size=1,
                     browser_download_url=f'https://github.com/{repo}/releases/download/v2.3.4/{filename}')
        return encoded(tag_name='v2.3.4', draft=False, prerelease=False, assets=[asset])
    if host == 'releases.hashicorp.com' and path.endswith('_SHA256SUMS'):
        return b'e' * 64 + b'  terraform-mcp-server_2.3.4_linux_amd64.zip\n'
    raise AssertionError('unexpected URL')


class ReleaseTests(unittest.TestCase):
    def test_complete_ordered_shards(self):
        ids = set()
        with tempfile.TemporaryDirectory() as temp:
            for i in range(8):
                r.collect(i, Path(temp), registry)
                data = json.loads((Path(temp) / f'releases-{i}.json').read_bytes())
                self.assertEqual([x['id'] for x in data],
                                 ['R001' if j == 75 else f'A{j:03}' for j in range(i+1, 101, 8) if j not in (5, 6)])
                for row in data:
                    self.assertEqual(row['status'], 'ok', row['id'])
                    self.assertEqual(row['version'], '2.3.4')
                    self.assertRegex(row['fingerprint'], '^[a-f0-9]{64}$')
                    self.assertRegex(row['at'], r'T\d\d:\d\d:\d\d\.\d{3}Z$')
                    self.assertEqual(set(row), {'id', 'source', 'status', 'at', 'version', 'fingerprint'})
                    ids.add(row['id'])
            self.assertEqual(len(ids), 98)
            self.assertEqual(len(list(Path(temp).iterdir())), 8)

    def test_latest_distributions_only(self):
        row = dict(id='A042', kind='pypi', name='awslabs.iam-mcp-server')
        files = [dict(packagetype='sdist', digests={'sha256': 'f'*64}),
                 dict(packagetype='bdist_wheel', digests={'sha256': 'a'*64})]

        def get(host, path):
            return encoded(info=dict(name='AWSLabs_iam-mcp-server', version='1.0rc1'),
                           releases={'0.9': [{'packagetype': 'sdist'}]}, urls=files)

        a = r.observe(row, get)
        self.assertEqual(a['version'], '1.0rc1')
        expected = '["sha256:' + 'a'*64 + '","sha256:' + 'f'*64 + '"]'
        self.assertEqual(a['fingerprint'], hashlib.sha256(expected.encode()).hexdigest())
        files.reverse()
        self.assertEqual(a['fingerprint'], r.observe(row, get)['fingerprint'])
        files.pop()
        self.assertNotEqual(a['fingerprint'], r.observe(row, get)['fingerprint'])

    def test_npm_name_integrity_version_validation(self):
        row = r.shard(0)[0]
        for field in [dict(name='other'), dict(dist={'integrity': 'sha512-AAAA'}), dict(version='bad\n')]:
            def get(host, path):
                data = json.loads(registry(host, path))
                return encoded(**(data | field))
            result = r.observe(row, get)
            self.assertEqual(result['status'], 'error')
            self.assertEqual(result['reason'], 'metadata_unavailable')
            self.assertEqual(set(result), {'id', 'source', 'status', 'reason', 'at'})

    def test_missing_go_digest(self):
        row = next(x for x in r.shard(1) if x['id'] == 'A034')

        def get(host, path):
            data = json.loads(registry(host, path))
            data['assets'][0]['digest'] = None
            return encoded(**data)

        self.assertEqual(r.observe(row, get)['status'], 'error')

    def test_rate_limit(self):
        self.addCleanup(r.PAUSED.clear)
        with patch.object(r, 'HTTPSConnection') as conn:
            conn.return_value.getresponse.return_value.__enter__.return_value.status = 429
            for _ in range(2):
                self.assertEqual(r.observe(r.shard(0)[0])['status'], 'error')
            conn.assert_called_once()

    def test_invalid_index(self):
        for value in [-1, 8, None]:
            with self.assertRaises(ValueError):
                r.shard(value)


if __name__ == '__main__':
    unittest.main()
