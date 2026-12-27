"""Offline fixtures for direct-900 artifact selection and restoration."""
import hashlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import warnings
import zipfile

spec = importlib.util.spec_from_file_location('scale_previous', Path(__file__).with_name('previous.py'))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


def run(num, **changes):
    repo = {'full_name': p.REPO, 'id': 42}
    row = dict(id=num, head_branch='main', path=p.WORKFLOW, workflow_id=7,
               event='schedule', status='completed', conclusion='success', head_sha='a'*40,
               repository=repo, head_repository=repo)
    row.update(changes)
    return row


class RestoreTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / 'previous'
        self.env = dict(GITHUB_REPOSITORY=p.REPO, GITHUB_RUN_ID='200', GITHUB_REF='refs/heads/main')
        self.current = run(200, status='in_progress', conclusion=None)
        self.rows = [run(198), run(199, event='push')]
        self.files = [('latest.json', b'{"members":[]}'), ('series.jsonl', b'{"n":1}\n{"n":2}\n')]
        self.overrides = {}
        self.artifacts = 1
        self.downloaded = []

    def api(self, path, binary=False):
        if path == 'runs/200':
            return self.current
        if path.startswith('workflows/7/runs?branch=main&status=success&per_page=100&page='):
            start = (int(path.split('=')[-1]) - 1) * 100
            return dict(total_count=len(self.rows), workflow_runs=self.rows[start:start+100])
        if path.startswith('runs/'):
            rid = int(path.split('/')[1])
            self.assertEqual(path, f'runs/{rid}/artifacts?name=rugsnare-direct-900&per_page=100')
            self.downloaded.append(rid)
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
                for name, body in self.files:
                    archive.writestr(name, body)
            self.zip = buf.getvalue()
            meta = dict(id=rid, head_sha='a'*40, head_branch='main',
                        repository_id=42, head_repository_id=42)
            art = dict(workflow_run=meta, name=p.NAME, id=1, expired=False,
                       size_in_bytes=len(self.zip), digest='sha256:' + hashlib.sha256(self.zip).hexdigest())
            art.update(self.overrides)
            return dict(total_count=self.artifacts, artifacts=[art] * self.artifacts)
        self.assertEqual((path, binary), ('artifacts/1/zip', True))
        return self.zip

    def restore(self):
        p.restore(self.env, self.api, self.root)

    def rejected(self):
        with self.assertRaises(ValueError):
            self.restore()
        self.assertFalse(self.root.exists() and any(self.root.iterdir()))

    def test_latest_trusted_pair_only(self):
        self.files.append(('../unrelated', b'ignored'))
        self.restore()
        self.assertEqual(self.downloaded, [199])
        self.assertEqual({f.name: f.read_bytes() for f in self.root.iterdir()}, dict(self.files[:2]))
        self.assertFalse((self.root.parent / 'unrelated').exists())
        with self.assertRaisesRegex(ValueError, 'unclean'):
            self.restore()

    def test_first_trusted_run_only(self):
        self.rows = [run(199, event='pull_request'), run(198, head_repository={'full_name': 'fork'}),
                     run(197, path='.github/workflows/direct-100.yml'), run(196, head_branch='pilot'),
                     run(195, conclusion='failure'), run(194, workflow_id=9)]
        self.restore()
        self.assertFalse(any(self.root.iterdir()))
        self.assertFalse(self.downloaded)

    def test_pagination(self):
        self.rows = [run(n, event='pull_request') for n in range(199, 99, -1)]
        self.rows.append(run(99, event='workflow_dispatch'))
        self.restore()
        self.assertEqual(self.downloaded, [99])

    def test_failed_or_incomplete_list_never_bootstraps(self):
        def error(*args):
            raise OSError('API unavailable')
        with self.assertRaises(OSError):
            p.restore(self.env, error, self.root)
        with self.assertRaisesRegex(ValueError, 'incomplete'):
            p.find_prior(self.current, lambda path: {'total_count': 1, 'workflow_runs': []})
        self.assertFalse(self.downloaded)

    def test_untrusted_or_stale_current_run(self):
        self.rows = [run(201)]
        self.rejected()
        self.rows.clear()
        for bad in [dict(event='workflow_run'), dict(head_repository=None), dict(head_branch='pilot'),
                    dict(path='.github/workflows/direct-100.yml')]:
            self.current = run(200, **bad)
            self.rejected()
        self.assertFalse(self.downloaded)

    def test_no_fallback_after_success(self):
        for self.artifacts in (0, 2):
            self.rejected()
        self.artifacts = 1
        for bad in [dict(expired=True), dict(digest='bad'), dict(size_in_bytes=p.ARCHIVE_LIMIT + 1),
                    dict(workflow_run={'id': 4}), dict(name='rugsnare-direct-100')]:
            self.overrides = bad
            self.rejected()
        self.assertEqual(self.downloaded, [199] * 7)

    def test_decompressed_limits(self):
        for key in ('STATE_LIMIT', 'SERIES_LIMIT'):
            with patch.object(p, key, 2):
                self.rejected()

    def test_required_members_are_unique_regular_json(self):
        state, history = self.files
        symlink = zipfile.ZipInfo('series.jsonl')
        symlink.external_attr = 0o120777 << 16
        for files in [[state], [history], [('../latest.json', state[1]), history],
                      [state, (symlink, history[1])], [state, ('series.jsonl', b'{}\nbad\n')],
                      [('latest.json', b'not-json'), history], [state, history, history]]:
            self.files = files
            with warnings.catch_warnings():
                warnings.filterwarnings('ignore', 'Duplicate name', UserWarning)
                self.rejected()


if __name__ == '__main__':
    unittest.main()
