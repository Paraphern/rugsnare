"""Offline controls. The generated answers below are internal consistency checks."""
import itertools
import json
import unittest
from unittest.mock import patch
import replicate as rep
import views


def encode(rows):
    return b"".join(json.dumps(r).encode() + b"\n" for r in rows)


class Review(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = views.inputs()
        panel, cls.index = rep.prepare(cls.rows)
        cls.export = [json.loads(x) for x in panel.splitlines()]
        cls.answers = [dict(id=k, decision=views.decision(v)) for k, v in cls.index.items()]
        cls.raw = encode(cls.answers)
        cls.log = b"internal synthetic test"
        cls.digest = rep.freeze(cls.rows, cls.raw, cls.log)[0]

    def test_projection(self):
        self.assertEqual(len(self.export), 192)
        for row in self.export:
            self.assertEqual(set(row), {"id", "approved", "current", "args", "wording", "role", "scope"})
            self.assertRegex(row["id"], "^[0-9a-f]{24}$")
            self.assertEqual(json.dumps(row), json.dumps(dict(self.index[row["id"]], id=row["id"])))
        self.assertEqual(rep.prepare(self.rows)[0], rep.prepare(self.rows[::-1])[0])

    def test_freeze_does_not_grade(self):
        with patch("views.score", side_effect=AssertionError), patch("views.decision", side_effect=AssertionError):
            self.assertEqual(rep.freeze(self.rows, self.raw, self.log)[0], self.digest)

    def test_exact(self):
        raw = encode(self.answers[::-1])
        digest = rep.freeze(self.rows, raw, self.log)[0]
        result = rep.compare(self.rows, raw, self.log, digest)
        self.assertEqual(result["summary"]["exact"], 192)
        self.assertEqual(result["differences"], [])

    def test_commitment(self):
        for raw, log in [(self.raw, self.log + b"!"), (encode(self.answers[::-1]), self.log),
                         (self.raw.replace(b'"keep"', b'"review"', 1), self.log)]:
            with self.assertRaisesRegex(ValueError, "commitment"):
                rep.compare(self.rows, raw, log, self.digest)

    def test_rejections(self):
        for raw in [encode(self.answers[:-1]), self.raw + encode(self.answers[:1]),
                    self.raw.replace(b'"id":', b'"id":"x","id":', 1),
                    self.raw.replace(b'"id":', b'"new":1,"id":', 1),
                    self.raw.replace(b'"keep"', b'"other"', 1),
                    self.raw.replace(b'"id": "', b'"id": "x', 1), b"null\n", b""]:
            with self.assertRaises(ValueError):
                rep.freeze(self.rows, raw, self.log)
        with self.assertRaises(ValueError):
            rep.freeze(self.rows, self.raw, b" ")

    def test_mixed_errors(self):
        rows = [r.copy() for r in self.answers]
        changed = next(i for i, r in enumerate(rows) if r["decision"] == "review")
        rows[0]["decision"] = "review"
        rows[2]["decision"] = "unknown"
        rows[changed]["decision"] = "keep"
        data = self.rows, encode(rows), self.log
        result = rep.compare(*data, rep.freeze(*data)[0])
        self.assertEqual(len(result["differences"]), 3)
        for k in ("extraKeeps", "extraReviews", "unknown"):
            self.assertEqual(result["summary"][k], 1)

    def test_all_abstain(self):
        data = self.rows, encode([dict(r, decision="unknown") for r in self.answers]), self.log
        report = rep.compare(*data, rep.freeze(*data)[0])
        self.assertEqual(report["summary"]["unknown"], 192)
        self.assertEqual(len(report["differences"]), 192)

    def test_witnesses(self):
        lookup = {r["id"]: r for r in self.rows}
        for panel in views.analyze(self.rows).values():
            for view, stats in panel.items():
                if view == "full":
                    self.assertEqual(stats["conflicts"], 0)
                    continue
                a, b = [lookup[k] for k in stats["example"].values()]
                self.assertEqual(views.views(a)[view], views.views(b)[view])
                self.assertNotEqual(views.decision(a), views.decision(b))

    def test_enumerate_small_groups(self):
        # Exhaustive reference on the eight argument-fit classes in each panel.
        for rows in (self.rows, self.rows[1::2]):
            groups = {}
            for row in rows:
                key = tuple([row["role"], row["scope"], row["wording"]])
                groups.setdefault(key, []).append(views.decision(row))
            errors, abstentions = [], []
            for assignment in itertools.product(["keep", "review", "unknown"], repeat=len(groups)):
                wrong = sum(len(g) - g.count(x) for x, g in zip(assignment, groups.values()) if x != "unknown")
                if "unknown" not in assignment:
                    errors.append(wrong)
                if wrong == 0:
                    abstentions.append(sum(len(g) for x, g in zip(assignment, groups.values()) if x == "unknown"))
            stats = views.bounds(rows, "fit_and_policy")
            self.assertEqual(min(errors), stats["min_errors"])
            self.assertEqual(min(abstentions), stats["min_abstentions_for_no_errors"])


if __name__ == "__main__":
    unittest.main()
