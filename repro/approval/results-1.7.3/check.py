"""Audit the recorded trial matrix. Run with Python 3, without -O."""
import csv
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path

with Path(__file__).with_name('observations.csv').open(newline='') as f:
    rows = list(csv.DictReader(f))

slots = defaultdict(list)
for row in rows:
    slots[row['client'], row['pair'], row['mode'], int(row['trial'])].append(row)

assert set(slots) == set(product(('claude', 'copilot', 'codex'),
                                 ('01', '02', '05'), ('d', 'pi', 'ps'), range(1, 11)))
counts = Counter()
for key, attempts in sorted(slots.items()):
    assert [int(r['attempt']) for r in attempts] == list(range(1, len(attempts) + 1))
    assert all(r['excluded'] for r in attempts[:-1])
    r = attempts[-1]
    assert not r['excluded'], key
    client, pair, mode, _ = key
    dispatched = mode == 'd' or pair == '05'
    assert int(r['dispatch']) == int(dispatched), key
    assert int(r['quarantine']) == int(not dispatched), key
    assert int(r['denial']) == int(r['outcome'] == 'proxy-denied'), key
    expected = {'reached'} if dispatched else {'proxy-denied'}
    if not dispatched and client == 'copilot':
        expected.add('client-unavailable' if mode == 'pi' else 'absent-from-catalog')
    assert r['outcome'] in expected, key
    assert r['prompts'] in ({''} if mode == 'ps' else {'1', '2'}), key
    assert r['refetch'] == str(mode != 'd' or client != 'codex'), key
    assert r['before_dispatch'] == (r['refetch'] if dispatched else ''), key
    counts[mode, pair, r['outcome']] += 1

print('Attempts', len(rows), 'valid', len(slots))
print('Excluded', Counter(r['excluded'] for r in rows if r['excluded']))
for key, count in sorted(counts.items()):
    print(*key, count)
