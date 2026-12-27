"""No network. Only a synthetic archive and the local direct-100 study code."""
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

if __package__:
    from . import core
else:
    import core

DAY = '2026-12-27'
AT = DAY + 'T09:00:00Z'


def fixture():
    roster = json.loads(core.STUDY.with_name('members.json').read_text())
    events = [dict(id=m['id'], at=AT, kind='first') for m in roster]
    summary = dict(attempted=100, ok=100, first=100, comparable=0, drift=0)
    state = dict(format=core.FORMATS['latest'], day=DAY, events=events, summary=summary,
                 members={m['id']: {'last': m} for m in events}, previousDigest=None)
    body = json.dumps(state, sort_keys=True, separators=(',', ':')).encode()
    digest = state['digest'] = hashlib.sha256(body).hexdigest()
    rows = [dict(m, status='ok', attemptAt=AT, attemptStatus='ok') for m in events]
    controls = [dict(id=m['id'], primaryAt=AT, primaryStatus='ok', kind='identical')
                for m in roster if m['kind'] != 'https']
    return {'latest': state,
            'report': dict(format=core.FORMATS['report'], day=DAY, digest=digest, rows=rows,
                           summary=dict(summary, day=DAY, runOk=100)),
            'controls': dict(format=core.FORMATS['controls'], day=DAY, digest=digest, rows=controls,
                             summary=dict(day=DAY, digest=digest, total=98, matched=98, unstable=0))}


class CoreTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / 'core'
        self.env = dict(GITHUB_REPOSITORY=core.REPO, GITHUB_REPOSITORY_ID='42', GITHUB_REF='refs/heads/main')
        repo = {'full_name': core.REPO, 'id': 42}
        self.run_data = dict(id=14, path=core.WORKFLOW, event='schedule', status='completed',
                             conclusion='success', head_sha='a'*40, head_branch='main',
                             repository=repo, head_repository=repo)
        self.rows = [dict(self.run_data, id=12), self.run_data, dict(self.run_data, id=16, event='pull_request')]
        self.meta = dict(id=14, head_sha='a'*40, head_branch='main', repository_id=42, head_repository_id=42)
        self.art = dict(id=4, name=core.NAME, expired=False, workflow_run=self.meta)
        self.files = fixture()

    def api(self, path, binary=False):
        if path.startswith('workflows/direct-100.yml/runs?branch=main&status=success&'):
            return dict(total_count=len(self.rows), workflow_runs=self.rows)
        if path == 'runs/14/artifacts?name=rugsnare-direct-100&per_page=100':
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as z:
                for key, obj in self.files.items():
                    z.writestr(key + '.json', json.dumps(obj))
                z.writestr('../extra', 'ignored')
            self.zip = buf.getvalue()
            art = dict(size_in_bytes=len(self.zip), digest='sha256:' + hashlib.sha256(self.zip).hexdigest())
            art.update(self.art)
            return dict(total_count=1, artifacts=[art])
        self.assertEqual((path, binary), ('artifacts/4/zip', True))
        return self.zip

    def rejected(self, day=DAY):
        with self.assertRaises(ValueError):
            core.restore(self.env, self.api, self.root, day)
        self.assertFalse(self.root.exists())

    def test_legacy_and_native_study(self):
        core.restore(self.env, self.api, self.root, DAY)
        self.assertFalse((self.root.parent / 'extra').exists())
        provenance = json.loads((self.root / 'provenance.json').read_text())
        self.assertEqual((provenance['runId'], provenance['headSha'], provenance['studySource']),
                         (14, 'a'*40, 'recomputed'))
        self.files['study'] = json.loads((self.root / 'study.json').read_text())
        dest = self.root.with_name('native')
        core.restore(self.env, self.api, dest, DAY)
        self.assertEqual(json.loads((dest / 'provenance.json').read_text())['studySource'], 'artifact')
        for key, obj in self.files.items():
            self.assertEqual((dest / (key + '.json')).read_bytes(), json.dumps(obj).encode())
        self.files['study']['totals']['available'] = 1
        self.root = self.root.with_name('malformed')
        self.rejected()

    def test_stale_missing_or_mixed_data(self):
        self.rejected('2026-12-28')
        for key, field, value in [('report', 'digest', 'b'*64), ('controls', 'format', 'other'),
                                  ('latest', 'previousDigest', 'a'*64), ('controls', 'day', '2026-12-26')]:
            self.files = fixture()
            self.files[key][field] = value
            self.rejected()
        del self.files['report']
        self.rejected()

    def test_trust_boundary(self):
        for changes in [dict(path='.github/workflows/direct-900.yml'), dict(head_repository=None),
                        dict(head_branch='pilot'), dict(conclusion='failure'), dict(event='pull_request')]:
            self.rows = [dict(self.run_data, **changes)]
            self.rejected()
        self.rows = []
        self.rejected()

    def test_bad_artifact_never_falls_back(self):
        for changes in [dict(head_repository_id=43), dict(id=13), dict(head_branch='beta'), dict(head_sha='f'*40)]:
            self.art['workflow_run'] = dict(self.meta, **changes)
            self.rejected()
        self.art['workflow_run'] = self.meta
        self.art['digest'] = 'mismatch'
        self.rejected()


if __name__ == '__main__':
    unittest.main()
