"""Synthetic GitHub API responses only. No credentials or network needed."""
import hashlib
import io
from pathlib import Path
import tempfile
import unittest
import zipfile

import previous as p


def run(num, branch='main', **fields):
    repo = {'full_name': p.REPO, 'id': 42}
    row = dict(id=num, head_branch=branch, path=p.WORKFLOW, workflow_id=7,
               event='schedule' if branch == 'main' else 'push',
               status='completed', conclusion='success', head_sha='a'*40,
               repository=repo, head_repository=repo)
    row.update(fields)
    return row


class RestoreTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / 'previous'
        self.env = dict(GITHUB_REPOSITORY=p.REPO, GITHUB_RUN_ID='10', GITHUB_REF='refs/heads/main')
        self.rows = [run(12), run(10), run(9, p.PILOT), run(8), run(5)]
        self.current = run(10)
        self.state = b'{"format":"rugsnare.direct/1"}'
        self.path = 'latest.json'
        self.overrides = {}
        self.downloaded = []

    def api(self, path, binary=False):
        if path == 'runs/10':
            return self.current
        if path.startswith('workflows/7/runs?'):
            selected = [r for r in self.rows if 'branch=' + r['head_branch'] + '&' in path]
            return dict(total_count=len(selected), workflow_runs=selected)
        if path.startswith('runs/'):
            row = next(r for r in self.rows if str(r['id']) == path.split('/')[1])
            self.downloaded.append(row['id'])
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, 'w') as archive:
                archive.writestr(self.path, self.state)
                archive.writestr('ignored/extra', b'irrelevant')
                if getattr(self,'series',None):
                    archive.writestr('series.jsonl', self.series)
            self.zip = buf.getvalue()
            meta = dict(id=row['id'], head_sha=row['head_sha'], head_branch=row['head_branch'],
                        repository_id=42, head_repository_id=42)
            art = dict(workflow_run=meta, name=p.NAME, id=1, expired=False,
                       size_in_bytes=len(self.zip), digest='sha256:' + hashlib.sha256(self.zip).hexdigest())
            art.update(self.overrides)
            return dict(total_count=1, artifacts=[art])
        self.assertEqual((path, binary), ('artifacts/1/zip', True))
        return self.zip

    def test_series(self):
        self.series = b'{"test":1}\n'
        self.restore()
        self.assertEqual((self.root / 'series.jsonl').read_bytes(), self.series)

    def restore(self):
        p.restore(self.env, self.api, self.root)

    def test_select_latest_main(self):
        self.restore()
        self.assertEqual(self.downloaded, [8])
        self.assertEqual([x.name for x in self.root.iterdir()], ['latest.json'])
        self.assertEqual((self.root / 'latest.json').read_bytes(), self.state)

    def test_skip_fork_event_path(self):
        self.rows = [run(9, event='pull_request'), run(8, head_repository={'full_name': 'other/fork'}),
                     run(7, path='other.yml'), run(6, p.PILOT, head_sha=p.PILOT_SHA)]
        self.restore()
        self.assertEqual(self.downloaded, [6])

    def test_no_unknown_pilot_bootstrap(self):
        for rows in ([], [run(6, p.PILOT)]):
            self.rows = rows
            with self.assertRaises(ValueError):
                self.restore()
            self.assertFalse(self.downloaded)

    def test_pilot_never_uses_main(self):
        self.env['GITHUB_REF'] = 'refs/heads/' + p.PILOT
        self.current = run(10, p.PILOT)
        self.rows = [run(9), run(7, p.PILOT, event='workflow_dispatch')]
        self.restore()
        self.assertFalse(any(self.root.iterdir()))
        self.assertFalse(self.downloaded)

    def test_failed_checks_stop_without_fallback(self):
        for bad in [dict(expired=True), dict(digest='bad'), dict(size_in_bytes=p.LIMIT + 1),
                    dict(workflow_run={'id': 4})]:
            self.overrides = bad
            with self.assertRaises(ValueError):
                self.restore()
            self.assertFalse(any(self.root.iterdir()))
        self.assertEqual(self.downloaded, [8] * 4)

    def test_only_exact_path(self):
        self.path = '../latest.json'
        with self.assertRaises(ValueError):
            self.restore()
        self.assertFalse((self.root.parent / 'latest.json').exists())

    def test_api_error_stops(self):
        def error(*args):
            raise OSError('API unavailable')
        with self.assertRaises(OSError):
            p.restore(self.env, error, self.root)
        self.assertFalse((self.root / 'latest.json').exists())


if __name__ == '__main__':
    unittest.main()
