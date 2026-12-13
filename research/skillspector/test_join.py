import unittest
from join import read, join, unique


class Checks(unittest.TestCase):
    def setUp(self):
        self.report = read('example-report.json')
        self.diff = read('example-diff.json')
        self.mapping = ['io.github.example/demo', '1.0.0', 'demo']

    def apply(self):
        return join(self.report,self.diff,*self.mapping)

    def test_summary(self):
        out = self.apply()
        self.assertEqual(out['observed_tool_counts'],{'DRIFT':1})
        self.assertNotIn('kopecks', str(out))
        self.assertNotIn('risk_score', out)

    def test_mapping(self):
        for i in range(3):
            with self.subTest(index=i):
                orig = self.mapping[i]
                self.mapping[i]='incorrect'
                with self.assertRaises(ValueError):
                    self.apply()
                self.mapping[i]=orig

    def test_evidence(self):
        row = self.diff[0]
        v = row['verdicts'][0]
        for bad in ([], [row,row], [dict(row,error='timeout')], [dict(row,verdicts=[])],
                    [dict(row,verdicts=[v,v])], [dict(row,verdicts=[dict(v,status='UNKNOWN')])]):
            with self.assertRaises(ValueError):
                join(self.report,bad,*self.mapping)

    def test_duplicate_keys(self):
        with self.assertRaises(ValueError):
            unique([('k',1),('k',2)])


if __name__ == '__main__':
    unittest.main()
