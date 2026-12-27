"""Check the frozen roster or aggregate a local, complete set of interval flags."""
import csv
import hashlib
from collections import Counter, defaultdict
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
PINS = {
    'members.csv': '1543b4f941b539d1d9ac04b025f0f3e6f585f607b0a5d293b4a85981fd5d7b66',
    'counts.csv': 'cf80e0bff79cadbe12e97dea1412d69367e514c4b586803c1f622510ef3afde1'
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def table(name):
    data = (HERE / name).read_bytes().replace(b'\r\n', b'\n')
    require(hashlib.sha256(data).hexdigest() == PINS[name], 'Unexpected revision of ' + name)
    return list(csv.DictReader(data.decode().splitlines()))


def check():
    members = table('members.csv')
    totals = table('counts.csv')
    require([r['id'] for r in members] == [f'A{i:03}' for i in range(1, 101)], 'IDs')
    require(len({r['member'] for r in members}) == 100, 'Duplicate member')
    require(len({r['sector'] for r in members}) == 17, 'Sectors')
    require([r['cohort'] for r in members] == ['existing'] * 29 + ['addition'] * 71, 'Cohorts')
    new = members[29:]
    repos = {r['repository'].lower() for r in new if r['repository']}
    require(len(repos) == 71 and repos.isdisjoint(r['repository'].lower() for r in members[:29]), 'Repositories')
    stars = [int(r['stars_20261227']) for r in new]
    require(stars == sorted(stars, reverse=True), 'Order')
    require(Counter(m['track'] for m in members) ==
            {r['track']: int(r['servers']) for r in totals}, 'Track mismatch')
    for row in totals:
        n, ever, last, intervals, changed, same, hidden = map(int, list(row.values())[1:])
        require(0 <= last <= ever <= n <= intervals, 'Member totals')
        require(0 <= hidden <= same <= changed <= intervals and hidden <= ever <= changed, 'Event totals')
    return members, totals


def rollup(members, intervals):
    groups = {r['id']: {} for r in members}
    for r in intervals:
        require(set(r) == {'id', 'step', 'changed', 'same_count'}, 'Columns')
        key = r['id']
        require(key in groups, 'Unknown member')
        step = int(r['step'])
        require(step > 0 and step not in groups[key], 'Repeated step')
        require(r['changed'] in ('0','1') and r['same_count'] in ('0','1'), 'Unknown outcome')
        groups[key][step] = (int(r['changed']), int(r['same_count']))
    out = defaultdict(Counter)
    for m in members:
        steps = groups[m['id']]
        n = len(steps)
        require(n > 0 and sorted(steps) == list(range(1, n+1)), 'Missing intervals')
        changed = sum(a for a, _ in steps.values())
        same = sum(a*b for a, b in steps.values())
        out[m['track']].update(servers=1, ever=int(changed > 0), last=steps[n][0],
                               intervals=n, changed=changed, same_size=same, hidden_servers=int(same > 0))
    return out


if __name__ == '__main__':
    roster, counts = check()
    require(len(sys.argv) <= 2, 'python3 -B check.py [intervals.csv]')
    if len(sys.argv) == 2:
        with open(sys.argv[1], newline='', encoding='utf-8') as f:
            grouped = rollup(roster, csv.DictReader(f))
        for t in counts:
            require(dict(grouped[t['track']]) == {k:int(v) for k,v in t.items() if k != 'track'}, 'Count mismatch')
        print('Supplied interval counts agree.')
    print('100 archived members, 71 added repositories. No network or execution of server code.')
