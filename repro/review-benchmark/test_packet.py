"""Exercise the stand-alone handoff without importing any expected labels."""
from pathlib import Path
import json
import tempfile
import unittest
import check_packet as c

HERE = Path(__file__).resolve().parent


def encode(rows):
    return b''.join(json.dumps(row).encode() + b'\n' for row in rows)


class Packet(unittest.TestCase):
    def setUp(self):
        self.ids = c.packet(HERE)
        self.rows = [dict(id=k, decision='unknown') for k in sorted(self.ids)]
        self.log = b'internal format check'

    def test_roundtrip(self):
        record = c.receipt(self.ids, encode(self.rows), self.log)
        c.verify(record, record['participant_sha256'])
        self.assertEqual(len(record['participant_sha256']), 64)
        self.assertNotIn('exact', record)

    def test_changed_files(self):
        initial = c.receipt(self.ids, encode(self.rows), self.log)
        changed = list(reversed(self.rows))
        for data, log in [(encode(changed), self.log), (encode(self.rows), self.log + b'!')]:
            with self.assertRaises(ValueError):
                c.verify(c.receipt(self.ids, data, log), initial['participant_sha256'])

    def test_changed_panel_or_instructions(self):
        with tempfile.TemporaryDirectory() as work:
            for changed in ['review-v1.jsonl', 'PARTICIPANT.md']:
                for name in ['review-v1.jsonl', 'PARTICIPANT.md']:
                    (Path(work) / name).write_bytes((HERE / name).read_bytes() +
                                                    (b'!' if name == changed else b''))
                with self.assertRaises(ValueError):
                    c.packet(Path(work))

    def test_invalid_submission(self):
        data = encode(self.rows)
        for bad in [data + data, data.replace(b'"decision":', b'"id":"x","decision":', 1),
                    data.replace(b'unknown', b'wrong', 1), data.replace(b'"id":', b'"extra":', 1),
                    encode(self.rows[1:]), b'null', b'', b'\xff']:
            with self.assertRaises(ValueError):
                c.receipt(self.ids, bad, self.log)
        with self.assertRaises(ValueError):
            c.receipt(self.ids, data, b'  \n')


if __name__ == '__main__':
    unittest.main()
