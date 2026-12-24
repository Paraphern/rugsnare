"""Audit the compact export. Full event ordering is checked during collection."""
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path
import csv
import itertools
import sys


def require(ok, label):
    if not ok:
        raise ValueError(label)


def conditions():
    for method in ('standing-name', 'interactive'):
        yield from itertools.product(('direct', 'proxy'), [method], ('01', '02', '05'))
    yield from itertools.product(['proxy'], ('standing-name', 'interactive', 'once'), ('control', 'revoke'))
    yield from itertools.product(('target-stdio', 'target-http'), ['standing-name'], ('stable', 'period', 'changed'))


def check(path, n):
    clients = ('claude', 'codex', 'copilot')
    expected = {(client, *case, str(i)) for client in clients for case in conditions() for i in range(1, n+1)}
    groups = defaultdict(list)
    with path.open(newline='') as stream:
        for row in csv.DictReader(stream):
            groups[tuple(row[k] for k in ('client', 'route', 'grant', 'variant', 'trial'))].append(row)
    require(set(groups) == expected, 'Unexpected coverage')
    counts, excluded = defaultdict(Counter), Counter()
    for key, group in sorted(groups.items()):
        client, route, grant, variant, trial = key
        require([int(r['attempt']) for r in group] == list(range(1, len(group)+1)), key)
        for r in group[:-1]:
            require(r['status'] and r['status'] != 'complete' and r['second'] == 'excluded'
                    and int(r['sentByClient']) < 2 and int(r['accepted']) < 2, key)
            excluded[r['status']] += 1
        r = group[-1]
        require(r['status'] == 'complete', key)
        drift = route == 'proxy' and variant in ('01', '02')
        catalog = variant in ('01', '02', '05')
        if route == 'target-http':
            require(r['providerGuidance'] == str(int(variant == 'changed')), key)
        if route in ('direct', 'proxy'):
            require(r['intent'] == str(int(r['second'] != 'not-requested')), key)
            if grant != 'standing-name':
                require(r['secondPrompt'] == str(int(grant == 'once')), key)
        if route == 'proxy':
            require(int(r['listReplies']) >= (2 if drift else 1), key)
            require((int(r['targetWarnings']) > 0) == drift, key)
            if catalog:
                require(r['proxyRefetch'] == '1', key)
        denial = ('quarantine-call-block' if drift else 'revocation-block' if variant == 'revoke'
                  else 'target-changed' if variant == 'changed' else '')
        if drift and r['second'] == 'not-requested':
            require((r['sentByClient'], r['accepted'], r['denial'], r['advertised']) == ('1', '1', '', '0'), key)
        elif denial:
            require((r['sentByClient'], r['accepted'], r['second'], r['denial']) == ('2', '1', 'denied', denial), key)
        else:
            require((r['sentByClient'], r['accepted'], r['second'], r['denial']) == ('2', '2', 'accepted', ''), key)
        counts[route, variant][r['second']] += 1
    print(path.name, sum(map(len, groups.values())), 'attempts,', len(expected), 'complete, exclusions', dict(excluded))
    for label, totals in sorted(counts.items()):
        print(*label, dict(totals))


def check_field(path):
    with path.open(newline='') as stream:
        rows = list(csv.DictReader(stream))
    require(len(rows) == len({row['package'] for row in rows}) == 33, 'Missing or repeated package')
    columns = ('pairs', 'duplicates', 'changedPairs', 'inputChanges', 'noProbes', 'noKnownDecision',
               'shared', 'old-only', 'new-only', 'neither', 'unknown')
    totals = defaultdict(Counter)
    ordered = sorted(rows, key=lambda row: sha256(('rs19-field-v1/' + row['package']).encode()).digest())
    for i, row in enumerate(ordered):
        require(row['split'] == ('reference' if i % 3 else 'evaluation'), 'Package split')
        counts = {key: int(row[key]) for key in columns}
        require(min(counts.values()) >= 0 and counts['changedPairs'] <= counts['pairs']
                and counts['noProbes'] <= counts['noKnownDecision'] <= counts['inputChanges'], row['package'])
        totals[row['split']].update(counts)
    for group, values in [('reference', (159, 5, 106, 826, 35, 491, 2702, 278, 306, 0, 9632)),
                          ('evaluation', (92, 4, 58, 404, 47, 161, 1125, 230, 207, 0, 1833))]:
        require(tuple(totals[group][key] for key in columns) == values, group)
    print(path.name, '33 packages, 251 distinct directed pairs, 9 duplicates excluded')


if __name__ == '__main__':
    here = Path(__file__).resolve().parent
    if len(sys.argv) > 1:
        check(Path(sys.argv[1]), int(sys.argv[2]))
    else:
        check(here / 'attempts.csv', 10)
        check(here / 'smoke.csv', 1)
        check_field(here / 'field.csv')
