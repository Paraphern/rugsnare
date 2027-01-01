"""Standard library checks for the local daily monitor."""
from copy import deepcopy
import unittest
from watch import blank, roster, SDW, record, update, sdw_update, normalized, parse, summary
from documented import fingerprint


def sample(t=1,h='p',n=10,log='current',**kw):
    return dict(at=f'2026-12-{t:02d}T00:00:00Z', digest=h, size=n, origin=log, setup='v',**kw)


def day(t, data):
    return dict(day='2026-12-%02d'%t, at=f'2026-12-{t:02d}T03:00:00Z',tree=t,body=str(t),data=data)


class Watch(unittest.TestCase):
    def setUp(self):
        self.routes=roster()
        self.s=blank(self.routes)
        self.slot=self.s['members']['A001']
        self.first=day(1,{'A001':sample()})
        update(self.s,self.first)

    def test_population(self):
        self.assertEqual(len(self.routes),100)
        self.assertEqual(len(SDW),4)
        self.assertEqual(normalized('pypi:A.b__c'), 'pypi:a-b-c')
        self.assertNotEqual(normalized('npm:a.b'),normalized('npm:a-b'))

    def test_repeat(self):
        snap=deepcopy(self.s)
        self.assertFalse(update(self.s,self.first))
        self.assertEqual(self.s,snap)
        with self.assertRaises(ValueError):
            update(self.s,dict(self.first,body='other'))

    def test_empty(self):
        update(self.s,day(3,{}))
        self.assertEqual(self.s['history'][-1]['gap_days'],1)
        self.assertEqual((self.slot['status'],self.slot['last']),('missing',sample()))

    def test_equal_count(self):
        update(self.s,day(2,{'A001':sample(2,'q')}))
        update(self.s,day(3,{'A001':sample(3,'q')}))
        s=summary(self.s)
        self.assertEqual((s['steps'],s['changes'],s['same_size']),(2,1,1))
        self.assertTrue(self.s['history'][-1]['steps'][0]['versus_start'])

    def test_no_false_rollback(self):
        record(self.slot,sample(3,'q'),'x')
        record(self.slot,sample(2),'y')
        self.assertEqual((self.slot['last']['digest'],self.slot['status']),('q','older'))
        record(self.slot,sample(4),'z')
        self.assertTrue(self.slot['events'][-1]['matches_start'])

    def test_annotation(self):
        record(self.slot,sample(2,ann=None),'x')
        self.assertEqual(self.slot.get('events'),None)
        record(self.slot,sample(3,ann='z'),'y')
        self.assertTrue(self.slot['events'][0]['annotation'])
        self.assertEqual(self.slot['changes'],0)

    def test_conflict(self):
        with self.assertRaises(ValueError):
            record(self.slot,sample(1,'q'),'x')
        with self.assertRaises(ValueError):
            record(self.slot,sample(2,n=9),'x')

    def test_duplicate_key(self):
        with self.assertRaises(ValueError):
            parse('{"id":1,"id":2}')

    def test_predecessor(self):
        self.slot.update(first=sample(log='predecessor'),last=sample(log='predecessor'))
        update(self.s,day(2,{'A001':sample(2,'q')}))
        self.assertEqual((summary(self.s)['steps'],summary(self.s)['boundaries']),(0,1))
        self.assertEqual(self.slot['first']['digest'],'p')
        self.assertEqual(self.slot['segment']['digest'],'q')

    def test_repeated_time(self):
        record(self.slot,sample(ann=None),'x')
        self.assertIn('ann',self.slot['last'])
        self.assertEqual(self.slot['status'],'carried')
        self.assertEqual(self.slot['steps'],0)

    def test_manifest(self):
        self.s['sources']['sdw']=dict(blob='validated')
        sdw_update(self.s,self.routes,None,'different')
        self.assertTrue(all(self.s['members'][k]['status']=='check_required' for k in SDW))
        sdw_update(self.s,self.routes,None,'validated')
        self.assertTrue(all(self.s['members'][k]['status']=='no_new_release' for k in SDW))

    def test_docs(self):
        a='<!-- START AUTOMATED TOOLS -->\n- **sample** - Some prose\n  - ' + chr(96)+'text'+chr(96)+': Field\n<!-- END AUTOMATED TOOLS -->'
        fp=lambda t:fingerprint('A034',t)['sha256']
        self.assertEqual(fp(a),fp(a.replace('Some','Other')))
        self.assertNotEqual(fp(a),fp(a.replace('text','name')))
        with self.assertRaises(ValueError):
            fp('unusable')


if __name__=='__main__':
    unittest.main()
