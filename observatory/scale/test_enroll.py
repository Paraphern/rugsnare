"""One-time adoption must fail closed on unrelated or replaced artifacts."""
import io
import hashlib
from pathlib import Path
import tempfile
import unittest
import zipfile
import enroll
from metadata import shard


class EnrollTest(unittest.TestCase):
    def test_pinned_input(self):
        day = '2026-12-27'
        repo = {'full_name': enroll.REPO, 'id': 42}
        run = dict(repository=repo, head_repository=repo, path=enroll.PATH, head_branch=enroll.BRANCH,
                   head_sha='c' * 40, event='push', id=11, status='completed', conclusion='success')
        ref = dict(id=11, head_sha=run['head_sha'], head_branch=enroll.BRANCH, repository_id=42, head_repository_id=42)
        pins, arts = [], []
        api = {'runs/11': run, 'runs/11/artifacts?per_page=100': {'total_count': 30, 'artifacts': arts}}
        for i in range(30):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, 'w') as archive:
                for name in ['batch', 'releases']:
                    archive.writestr(f'{name}-{i}.json', '[' + ','.join(['{}'] * 40) + ']')
            b = buf.getvalue()
            api[f'artifacts/{i+1}/zip'] = b
            digest = 'sha256:' + hashlib.sha256(b).hexdigest()
            pins.append(dict(id=i+1, shard=i, digest=digest, size=len(b)))
            arts.append(dict(id=i+1, digest=digest, size_in_bytes=len(b), name=f'q-{i}', expired=False,
                             workflow_run=ref))
        config = dict(day=day, runId=11, commit=run['head_sha'], artifacts=pins)
        def restore(d=day):
            with tempfile.TemporaryDirectory() as root:
                target = Path(root) / 'parts'
                enroll.restore(config, d, lambda key, binary=False: api[key], target)
                self.assertEqual(len(list(target.iterdir())), 60)
        restore()
        with self.assertRaises(ValueError):
            restore('2026-12-28')
        run['head_branch'] = 'another'
        with self.assertRaises(ValueError):
            restore()
        run['head_branch'] = enroll.BRANCH
        api['artifacts/30/zip'] += b'changed'
        with self.assertRaises(ValueError):
            restore()

    def test_public_metadata_matches_samples(self):
        rows = [r for i in range(30) for r in shard(i)]
        self.assertEqual(len(rows), 900)
        self.assertEqual(len({r['id'] for r in rows}), 900)
        self.assertTrue(all(r['id'] == r['sample'] and r['kind'] in {'npm','pypi'} for r in rows))
