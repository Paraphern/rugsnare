"""Synthetic comparisons. No installations, external data or live calls."""
import unittest
from measure import compare, describe, kind, pair, project

def catalog(*rows):
    return project([[c*64 for c in r] for r in rows])

class TestMeasure(unittest.TestCase):
    def test_equal_counts(self):
        a,b=catalog('abcd'),catalog('abce')
        self.assertEqual(compare(a,b),[0,0,1,0,0,1])
        self.assertEqual(kind(compare(a,b)),'outputSchema')
        self.assertEqual(kind(compare(a,catalog('ebcd'))),'balanced_names')
        self.assertEqual(kind(compare(a,catalog('acdd'))),'multiple_fields')
        with self.assertRaises(ValueError):
            catalog('abcd','abce')

    def test_must_match_both_digests_versions_and_event_time(self):
        l=dict(at='2026-11-30T00:00:00Z',profile='same',protocol='p',match=True,version='1',
               count=1,digest='before',extras=None,day='20',pos=1,seq=1,oid=3)
        r=dict(l,at='2026-12-01T04:00:00Z',version='2',digest='after',pos=2,seq=2,oid=9)
        x={'before':catalog('abca'),'after':catalog('abcb')}
        key=('B009','20',r['at'],'before','after','1','2')
        event={'event':8,'full':True,'stats':[0,0,1,0,0,1]}
        def diff(row):
            return pair('B009',{'kind':'npm','sector':'office'},l,row,x,{key:event})
        self.assertEqual(diff(r)['indexed'],'full_match')
        self.assertEqual(diff(dict(r,at='2026-12-01T04:00:01Z'))['indexed'],'unmatched')
        self.assertEqual(diff(dict(r,version='3'))['indexed'],'unmatched')
        self.assertEqual(diff(dict(r,protocol='q'))['sameSetup'],0)
        self.assertEqual(diff(dict(r,profile='new'))['sameSetup'],0)
        self.assertEqual(diff(dict(r,day='21'))['sameSetup'],0)
        self.assertIsNone(diff(r)['extrasChanged'])
        self.assertEqual(describe([diff(r)])['unchangedCount'],1)
        event['stats']=[0,0,1,0,1,0]
        self.assertEqual(diff(r)['indexed'],'field_mismatch')

    def test_unknown_result_is_not_a_zero_rate(self):
        self.assertIsNone(describe([])['medianHours'])

if __name__=='__main__':unittest.main()
