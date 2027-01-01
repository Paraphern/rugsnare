"""Known-answer cases for the count-only archive, plus denominator checks."""
import csv
from datetime import date,timedelta
import gzip
from hashlib import sha256
from pathlib import Path
import tempfile
import unittest

from secondary import compare, ingest, registry, supplement, totals
from watch import blank, normalized, roster, update
from test_watch import day, sample


def row(n,count=4,sources='declared',runner='0.1'):
    return ['A001',f'2026-10-{n:02d}T11:00:00Z',str(n),count,runner,sources]


class Secondary(unittest.TestCase):
    def setUp(self):
        self.routes=roster()
        self.ids=registry(self.routes,normalized)
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        self.manifest=self.root/'MANIFEST.csv'
        self.entries=[]
        self.ref='a'*40
        self.key=next(iter(self.ids))

    def publish(self,n,count):
        dt=date(2026,10,23)+timedelta(days=n)
        d=dt.isoformat()
        kind,name=self.key.split(':',1)
        raw=('registry_type,ident,observed_at,version,tool_count,runner_version,outcome,reached_level,sources\n'
             +f'{kind},{name},{d}T00:15:00Z,1.{n},{count},0.1,ok,2,declared\n')
        b=gzip.compress(raw.encode(),mtime=0)
        (self.root/(d+'.csv.gz')).write_bytes(b)
        self.entries.append(['stdio_sandbox',d,dt.strftime('stdio_sandbox/daily/%Y/%m/%Y-%m-%d.csv.gz'),
                             1,len(b),sha256(b).hexdigest()])
        with self.manifest.open('w',newline='') as f:
            w=csv.writer(f)
            w.writerow('dataset day path rows bytes sha256'.split())
            w.writerows(self.entries)

    def read(self,prev=None):
        return ingest(prev or {},self.root,self.ref,self.ids,normalized)

    def test_denominators(self):
        s=blank(self.routes)
        update(s,day(1,{'A001':sample(),'A002':sample(),'A003':sample(log='predecessor')}))
        update(s,day(2,{'A001':sample(),'A002':sample(2),'A003':sample(2)}))
        self.assertFalse(supplement(s,self.routes,None,None,normalized)['checked'])
        classes=s['research']['coverage_v1']['groups']
        self.assertEqual(classes['comparable'],['A002'])
        self.assertEqual(classes['single_reading'],['A001'])
        self.assertEqual(classes['boundary_only'],['A003'])
        self.assertEqual(len(classes['incomplete']),93)
        self.assertEqual(len(classes['release_archive']),4)

    def test_distinct_routes(self):
        self.assertEqual(len(self.ids),95)
        self.assertEqual(self.ids['pypi:awslabs-iam-mcp-server'],'A042')

    def test_channels(self):
        x=[row(1,4,'declared;npm_latest'),row(2,5,'npm_latest'),row(3,4)]
        self.assertEqual([(p['left'],p['right']) for p in compare(x)],[(4,5),(4,4)])

    def test_deduplicate_shared_pair(self):
        a,b=[row(n,4,'declared;npm_latest') for n in (1,2)]
        self.assertEqual(len(compare([a,b])),1)
        self.assertEqual(len(compare([a,b])[0]['channels']),2)

    def test_no_bridge(self):
        for middle in (row(2,None),row(2,5,runner='0.2')):
            self.assertEqual(compare([row(1),middle,row(3)]),[])

    def test_duplicate(self):
        with self.assertRaises(ValueError):
            compare([row(1),row(1)])

    def test_zero_and_unknown(self):
        r=[row(1,0),row(2,3),row(3,None)]
        self.assertEqual(totals(r,compare(r))['size_changes'],1)

    def test_seed_append_replay(self):
        self.publish(0,5)
        self.publish(1,6)
        a=self.read()
        self.assertEqual(a['new_size_changes'],[])
        self.assertEqual(a['totals']['size_changes'],1)
        (self.root/'2026-10-23.csv.gz').unlink()
        self.publish(2,3)
        b=self.read(a)
        self.assertEqual(b['new_days'],['2026-10-25'])
        self.assertEqual(len(b['new_size_changes']),1)
        self.assertEqual(self.read(b)['new_size_changes'],[])
        self.assertEqual(len(a['rows']),2)

    def test_checksum(self):
        self.publish(0,5)
        p=self.root/'2026-10-23.csv.gz'
        p.write_bytes(b'0'*p.stat().st_size)
        with self.assertRaisesRegex(ValueError,'checksum'):
            self.read()

    def test_published_revision(self):
        self.publish(0,5)
        a=self.read()
        self.manifest.write_text(self.manifest.read_text().replace(self.entries[0][-1],'0'*64))
        with self.assertRaisesRegex(ValueError,'revised'):
            self.read(a)

    def test_previous_payload_changed(self):
        self.publish(0,5)
        a=self.read()
        a['rows'][0][3]=33
        with self.assertRaisesRegex(ValueError,'prior count records'):
            self.read(a)

    def test_separate_profiles(self):
        from documented import fingerprint
        doc='**The `core` profile** is `a`, plus `b` in workspace mode.\n## Which tool for which question\n## `a`\n## `b`\n## Workspace mode'
        a=fingerprint('A043',doc)
        b=fingerprint('A043',doc.replace('is `a`','is `b`'))
        self.assertEqual((a['count'],a['core_count']),(2,1))
        self.assertNotEqual(a['sha256'],b['sha256'])
        with self.assertRaises(ValueError):
            fingerprint('A043',doc.replace('is `a`','is `z`'))

    def test_names_and_subheadings(self):
        from documented import fingerprint
        doc='## First search and source read\n## search\n### Notes\n## read\n## Defaults, limits and evidence'
        self.assertEqual(fingerprint('A094',doc)['count'],2)
        with self.assertRaises(ValueError):
            fingerprint('A094',doc.replace('## read','## Release notes'))

    def test_calendar_gap(self):
        self.publish(0,5)
        self.publish(2,3)
        with self.assertRaisesRegex(ValueError,'missing publication'):
            self.read()

if __name__=='__main__':
    unittest.main()
