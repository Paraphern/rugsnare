"""Known-answer cases for the publication and observation clocks."""
from copy import deepcopy
import unittest
from test_watch import day, sample
from watch import blank, roster, update, summary, restore_coverage, attach


class Study(unittest.TestCase):
    def setUp(self):
        self.routes=roster()
        self.state=blank(self.routes)
        self.files=[]

    def add(self,n,x=None,count=None):
        d=day(n,{'A001':x} if x else {})
        if count is not None:
            d['source_counts']={'A001':count}
        self.files.append(d)
        update(self.state,d)

    def report(self):
        return attach(self.state,self.routes)

    def test_seed_only(self):
        self.add(1,sample())
        t=self.report()['full']
        self.assertIsNone(t['all']['rate_per_pair'])
        self.assertIsNone(t['all']['same_count_share'])
        self.assertEqual(t['unpaired'],96)

    def test_missing_is_not_recent(self):
        self.add(1,sample())
        self.add(2)
        d=self.report()['published'][-1]
        self.assertEqual((d['present'],d['unknown'],d['within_7d']),(0,96,0))
        self.assertEqual(summary(self.state)['within_7d'],0)
        self.assertEqual(self.state['members']['A001']['last'],sample())

    def test_gap_then_repeat(self):
        self.add(1,sample())
        self.add(2)
        self.add(3,sample())
        self.add(4,sample(4,'q'))
        self.add(5,sample(5,'r'))
        r=self.report()
        self.assertEqual(r['published'][3]['gaps'],['A001'])
        self.assertEqual(r['published'][4]['gaps'],[])
        self.assertEqual((r['full']['all']['pairs'],r['full']['without_gaps']['pairs']),(2,1))

    def test_uninterrupted_carry(self):
        self.add(1,sample())
        self.add(2,sample())
        self.add(3,sample(3,'q'))
        self.assertEqual(self.report()['full']['without_gaps']['pairs'],1)

    def test_gap_publication(self):
        self.add(1,sample())
        self.add(3,sample(3,'q'))
        r=self.report()['full']
        self.assertEqual((r['publication_gaps'],r['without_gaps']['pairs']),(1,0))

    def test_provider_counter_jump(self):
        self.add(1,sample(),0)
        self.add(2,sample(2),2)
        r=self.report()
        self.assertEqual(r['published'][1]['counter_review'],['A001'])
        self.assertEqual(r['full']['all']['changed'],0)

    def test_repeated_counter_reset(self):
        self.add(1,sample(),5)
        self.add(2,sample(),1)
        self.add(3,sample(3,'q'),2)
        r=self.report()
        self.assertEqual(r['published'][1]['carried_counter_review'],['A001'])
        self.assertEqual(r['published'][2]['counter_review'],[])
        self.assertEqual(r['full']['all']['changed'],1)

    def test_annotation(self):
        self.add(1,sample())
        self.add(2,sample(2,ann=None))
        self.add(3,sample(3,ann='hint'))
        r=self.report()['full']
        self.assertEqual((r['annotation_missing']['pairs'],r['all']['annotations'],r['all']['changed']),(1,1,0))

    def test_previous_vs_origin(self):
        for i,k in enumerate('pqqp',1):
            self.add(i,sample(i,k))
        r=self.report()['full']
        self.assertEqual((r['all']['changed'],r['all']['persistent'],r['all']['returns']),(2,1,1))
        self.assertEqual((r['fully_inside']['all']['pairs'],r['before_window']['pairs']),(2,1))

    def test_anchor_changed(self):
        self.add(1,sample())
        self.add(2,sample(2,'q'))
        self.state['history'][-1]['steps'][0]['start']='invented'
        with self.assertRaises(ValueError):
            self.report()

    def test_broken_chain(self):
        self.add(1,sample())
        self.add(2,sample(2,'q'))
        self.state['history'][-1]['steps'][0]['before']=sample(h='other')
        with self.assertRaises(ValueError):
            self.report()

    def test_changed_setup(self):
        self.add(1,sample(log='predecessor'))
        self.add(2,sample(2,'q'))
        self.add(3,sample(3,'r'))
        t=self.report()['full']
        self.assertEqual((t['including_boundaries']['changed'],t['all']['changed']),(2,1))
        self.assertEqual(t['including_boundaries']['returns'],0)
        self.assertEqual(t['fully_inside']['all']['changed'],1)

    def test_older_and_late(self):
        self.add(2,sample(2))
        self.add(3,sample(1))
        self.add(4,sample(3,'x'))
        t=self.report()['published'][-1]
        self.assertEqual((t['delayed'],t['gaps']),(1,['A001']))

    def test_upgrade(self):
        self.add(1,sample())
        self.add(2,sample(2,'q'))
        prior=deepcopy(self.state)
        for d in prior['history']:
            del d['by_member']
        with self.assertRaises(ValueError):
            restore_coverage(prior,self.routes,self.files[:1])
        restore_coverage(prior,self.routes,self.files)
        self.assertEqual(prior,self.state)

    def test_notes_and_replay(self):
        self.add(1,sample())
        self.add(2,sample(2,'q'))
        self.state['research']={'notes':['locked']}
        a=self.report()
        self.assertFalse(update(self.state,self.files[-1]))
        self.assertEqual(a,self.report())
        self.assertEqual(self.state['research']['notes'],['locked'])

    def test_fixed_followup(self):
        from study import followup
        from check import check
        regs={m['id']:{**self.routes[m['id']],**m} for m in check()[0]}
        for n,h in enumerate('pqpppppp',1):
            self.add(n,sample(n,h))
        days=self.state['history']
        from study import audit
        steps,_=audit(self.state,regs)
        a=followup(days,steps,regs,'2026-12-01')
        self.assertEqual(a['paired_endpoints'],dict(members=1,intervals=7,adjacent_changes=2,affected=1,endpoint_changes=0))
        b=followup(days[:1]+days[2:-1],steps,regs,'2026-12-01')
        self.assertEqual(b['missing'],['2026-12-02'])
        self.assertEqual(b['pending'],['2026-12-08'])
        self.assertNotIn('paired_endpoints',b)

    def test_week_starts_in_gap(self):
        for n in (1,2,5,6,7,8,9,10):
            self.add(n,sample(n,str(n)))
        r=self.report()['trailing_seven_days']
        self.assertEqual((r['all']['pairs'],r['publication_gaps'],r['without_gaps']['pairs']),(6,1,5))

    def test_week_with_varying_hour(self):
        for n in range(1,11):
            self.add(n,sample(n,str(n)))
        self.state['history'][2]['at']='2026-12-03T03:30:00Z'
        r=self.report()['trailing_seven_days']
        self.assertEqual((r['all']['pairs'],r['publication_gaps']),(8,0))

    def test_seven_day_window(self):
        for day_no in range(1,11):
            self.add(day_no,sample(day_no,str(day_no)))
        r=self.report()['trailing_seven_days']
        self.assertEqual((r['all']['pairs'],r['fully_inside']['all']['pairs']),(7,6))


if __name__=='__main__':
    unittest.main()
