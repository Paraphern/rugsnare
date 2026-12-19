"""Controls operate on copies of the archived observations, never on a client."""
import copy
import unittest

from recount import MATRIX, ORDER, REFERENCE, position, recount


class TestTiming(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = MATRIX["check"](REFERENCE, list(MATRIX["VERSIONS"]))

    def test_denominators(self):
        groups = recount(self.rows)
        self.assertEqual(len(groups), 12)
        for (_, _, _, category), totals in groups.items():
            n = 20 if category == "order-control" else 40
            self.assertEqual(sum(totals[t] for t in ORDER), n)
            self.assertEqual(totals["n"], n)
            if category == "order-control":
                self.assertEqual(totals["accepted"], n)
        self.assertEqual(len(recount(self.rows, detail=True)), 36)

    def test_late_is_separate_from_no_call(self):
        g = recount(self.rows)["copilot", "1.0.114", "proxy", "contract-edit"]
        self.assertEqual([g[k] for k in ORDER], [0, 2, 0, 38])
        self.assertEqual((g["explicit_denial"], g["accepted"]), (2, 0))

    def test_intermediary_is_not_client(self):
        g = recount(self.rows)["codex", "0.164.0", "proxy", "contract-edit"]
        self.assertEqual([g[k] for k in ORDER], [0, 0, 40, 0])

    def test_changed_order_is_reported(self):
        baseline = next(r for r in self.rows if r["client"] == "claude"
                        and r["case"] == "01" and r["route"] == "direct")
        clone = copy.deepcopy(baseline)
        clone["hostRefetchedBeforeSecondCall"] = False
        self.assertEqual(position(baseline), "before")
        self.assertEqual(position(clone), "after_only")
        clone["hostRefetched"] = False
        self.assertEqual(position(clone), "no_refetch")
        clone["hostRefetchedBeforeSecondCall"] = None
        with self.assertRaises(ValueError):
            position(clone)

    def test_missing_slot_rejected(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            name = "claude.jsonl"
            lines = (REFERENCE / name).read_text().splitlines(keepends=True)
            (Path(tmp) / name).write_text("".join(lines[1:]))
            with self.assertRaisesRegex(ValueError, "missing slots"):
                MATRIX["check"](Path(tmp), ["claude"])


if __name__ == "__main__":
    unittest.main()
