"""Offline checks for the optional pip evidence. No package code is loaded."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import prepare


def data(ver='1', char='a'):
    return [dict(metadata=dict(name=n, version=v),
                 download_info=dict(url='file:///not-retained',
                                    archive_info=dict(hashes=dict(sha256=d*64))))
            for n, v, d in [('A_First', ver, char), ('B.Second', '2', 'b')]]


class Origin(unittest.TestCase):
    def measure(self, v='1', ch='a', reverse=False):
        items = data(v, ch)
        installed = [('a-first', v), ('b-second', '2')]
        return prepare.pip_evidence(items[::-1] if reverse else items, installed)

    def test_order_and_closed_fields(self):
        record = self.measure()
        self.assertEqual(self.measure(reverse=True), record)
        self.assertEqual(set(record), {'kind', 'count', 'versionSet', 'distributionSet'})
        self.assertEqual((record['count'], record['kind']), (2, 'pip-v1'))
        for key in ('versionSet', 'distributionSet'):
            self.assertRegex(record[key], '^[0-9a-f]{64}$')

    def test_version_and_distribution(self):
        a, b, c = self.measure(), self.measure('2'), self.measure(ch='c')
        for k in ('distributionSet', 'versionSet'):
            self.assertNotEqual(a[k], b[k])
        self.assertEqual(a['versionSet'], c['versionSet'])
        self.assertNotEqual(a['distributionSet'], c['distributionSet'])

    def test_incomplete(self):
        versions = [('a-first', '1'), ('b-second', '2')]
        self.assertIsNone(self.measure(ch='x'))
        self.assertIsNone(prepare.pip_evidence(data(), versions[:1]))
        self.assertIsNone(prepare.pip_evidence(data()*2, versions*2))
        no_hash = data()
        del no_hash[-1]['download_info']['archive_info']['hashes']
        partial = prepare.pip_evidence(no_hash, versions)
        self.assertEqual(partial['versionSet'], self.measure()['versionSet'])
        self.assertIsNone(partial['distributionSet'])

    def test_installed_metadata(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(prepare, 'SITE', Path(tmp).resolve()):
            site = prepare.SITE
            self.assertIsNone(prepare.installed_evidence(data()))
            for n, v in [('a_first', '1'), ('b_second', '2')]:
                d = site / (n+'-'+v+'.dist-info')
                d.mkdir()
                p = d / 'METADATA'
                p.write_text(f'Name: {n}\nVersion: {v}\n')
            self.assertEqual(prepare.installed_evidence(data()), self.measure())
            p.write_text('Name: b_second\nVersion: 2\nVersion: 2\n')
            self.assertIsNone(prepare.installed_evidence(data()))

    def test_only_pilot_and_unmodified_legacy_output(self):
        import json
        with tempfile.TemporaryDirectory() as tmp, patch.object(prepare,'SITE',Path(tmp).resolve()), \
                patch.object(prepare,'REPORT',Path(tmp)/'report.json'):
            for name in ['awslabs.iam-mcp-server', 'unrelated']:
                site = prepare.SITE
                d=site/(name+'.dist-info')
                d.mkdir()
                (d/'METADATA').write_text(f'Name: {name}\nVersion: 1\n')
                (d/'entry_points.txt').write_text(f'[console_scripts]\n{name} = stub:main\n')
                (site/'bin').mkdir(exist_ok=True)
                entry=site/'bin'/name
                entry.write_text('#!/usr/bin/python3\n')
                item=data()[0]
                item['requested']=True
                item['metadata']['name']=name
                item['download_info']['url']='https://files.pythonhosted.org/fixture.whl'
                prepare.REPORT.write_text(json.dumps({'install':[item]}))
                with patch.object(prepare,'installed_evidence',wraps=prepare.installed_evidence) as spy:
                    got=prepare.resolve(name,name)
                    self.assertEqual(spy.call_count, int(name!='unrelated'))
                    self.assertEqual('origin' in got, name!='unrelated')
                del item['download_info']['archive_info']
                prepare.REPORT.write_text(json.dumps({'install':[item]}))
                self.assertEqual(prepare.resolve(name,name), dict(entry=str(entry),version='1'))
