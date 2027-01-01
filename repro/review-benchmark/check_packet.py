"""Verify review-v1 files and record their hashes without loading the answer key."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

PANEL = '08f52766e6ebf658143f2b76155f7169ea26681803ad21a0709cca615e164276'
INSTRUCTIONS = '09b7bf437961ce010e8929f813d03895adcbf46eee2f613d89861daf12a156c2'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def unique(pairs):
    require(len(pairs) == len(dict(pairs)), 'Duplicate JSON key')
    return dict(pairs)


def packet(directory):
    data = (directory / 'review-v1.jsonl').read_bytes().replace(b'\r\n', b'\n')
    guide = (directory / 'PARTICIPANT.md').read_bytes().replace(b'\r\n', b'\n')
    require(sha256(data).hexdigest() == PANEL, 'Wrong review-v1 file')
    require(sha256(guide).hexdigest() == INSTRUCTIONS, 'Wrong instructions')
    rows = [json.loads(line) for line in data.splitlines()]
    ids = {x['id'] for x in rows}
    require(len(rows) == len(ids) == 192, 'Unexpected row count')
    return ids


def receipt(ids, answers, method):
    require(method.decode('utf-8').strip(), 'Missing method record')
    seen = set()
    for line in answers.decode('utf-8').splitlines():
        obj = json.loads(line, object_pairs_hook=unique)
        require(type(obj) is dict and set(obj) == {'id', 'decision'}, 'Invalid fields')
        key = obj['id']
        require(type(key) is str and key in ids and key not in seen, 'Unknown or duplicate ID')
        require(obj['decision'] in ('keep', 'review', 'unknown'), 'Invalid decision')
        seen.add(key)
    require(seen == ids, 'Missing rows. Use unknown for an abstention.')
    record = dict(edition='review-v1', inputs=PANEL, instructions=INSTRUCTIONS,
                  answers=sha256(answers).hexdigest(), method=sha256(method).hexdigest())
    data = json.dumps(record, sort_keys=True, separators=(',', ':')).encode()
    return dict(participant_sha256=sha256(data).hexdigest(), **record)


def verify(record, prior):
    require(record['participant_sha256'] == prior, 'Files differ from earlier receipt')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('answers', type=Path, nargs='?')
    parser.add_argument('method', type=Path, nargs='?')
    parser.add_argument('--verify', metavar='PRIOR')
    args = parser.parse_args()
    ids = packet(Path(__file__).resolve().parent)
    if args.answers is None and args.method is None and args.verify is None:
        print('review-v1 verified. 192 synthetic rows and the matching instructions.')
        return
    require(args.answers and args.method, 'Supply both answers.jsonl and method.txt')
    record = receipt(ids, args.answers.read_bytes(), args.method.read_bytes())
    if args.verify is not None:
        verify(record, args.verify)
    print(json.dumps(record, indent=2, sort_keys=True))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, RecursionError) as error:
        sys.exit(f'Stopped: {error}')
