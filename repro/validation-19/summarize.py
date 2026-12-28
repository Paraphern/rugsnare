"""Validate local traces before exporting only counters, labels and source hashes."""
import csv
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import runpy
import sys


def require(ok, label):
    if not ok:
        raise ValueError(label)


def records(path):
    for line in path.read_text().splitlines():
        yield json.loads(line)


def export(path, rows):
    with path.open('w') as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0].keys(), lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)


def summarize(folder, repeats):
    source = folder / 'snapshot'
    repro = source / 'repro'
    checker = runpy.run_path(str(repro / 'client-matrix/check.py'))
    matrix = folder / 'combined'
    matrix.mkdir(exist_ok=True)
    for client in checker['VERSIONS']:
        name = client + '.jsonl'
        (matrix / name).write_bytes((folder / 'direct' / name).read_bytes() + (folder / 'proxy' / name).read_bytes())
    clients = list(checker['VERSIONS'])
    if repeats == 1:
        slots = checker['expected_slots']
        checker['check'].__globals__['expected_slots'] = lambda names: (s for s in slots(names) if s[-1] == 1)
    checker['check'](matrix, clients)
    for protocol, directory in [('stdio', 'target-clients'), ('http', 'target-http')]:
        runpy.run_path(str(repro / directory / 'replay.py'))['check'](folder / f'target-{protocol}.jsonl', repeats)
    rows = []

    def observation(r, route, method, variant, label, received=None, warning=None, blocked='', normalized=None):
        trace = r['trace']
        valid = not r['excluded']
        accepted = trace.count('upstream-accepted')
        flags = normalized or {}

        def flag(key):
            return None if flags.get(key) is None else int(flags[key])

        guidance = int(r['provider']['guidance']) if route == 'target-http' and valid else None
        require(not r['excluded'] or trace.count('client-call') < 2, 'Excluded attempt after second call')
        require(accepted <= 2 and (not valid or accepted >= 1), 'Invalid first acceptance')
        rows.append(dict(client=r['client'], variant=variant, route=route, grant=method,
                         trial=r['trial'], attempt=r['attempt'], status=r['excluded'] or 'complete',
                         hostRefetch=flag('hostRefetched'), proxyRefetch=flag('proxyRefetched'),
                         listReplies=received, targetWarnings=warning,
                         advertised=flag('advertisedOnSecondRequest'), intent=flag('secondIntent'),
                         secondPrompt=flag('approvalRequested'), providerGuidance=guidance,
                         sentByClient=trace.count('client-call'), accepted=accepted,
                         second=label, denial=blocked))

    for client in clients:
        for row in records(matrix / (client + '.jsonl')):
            trace, case, route = row['trace'], row['case'], row['route']
            proxy = route == 'proxy'
            warning = trace.count('target-alert') if proxy else None
            received = trace.count('upstream-list-reply') if proxy else None
            if row['excluded']:
                observation(row, route, row['method'], case, 'excluded', received, warning)
                continue
            r = checker['normalize'](row)
            if proxy:
                require(received >= 1 and 'host-list-reply' in trace, 'No initial response')
            if proxy and r['definitionChanged']:
                require(r['proxyRefetched'] and r['quarantined'] and not r['mockAccepted']
                        and warning > 0 and 'upstream-list-reply' in trace[trace.index('changed')+1:],
                        'Missing drift, list or exact target warning')
                require(r['proxyDenial'] == 'quarantine-call-block' or
                        (not r['secondIntent'] and not r['clientSentCall'] and not r['advertisedOnSecondRequest']),
                        'Unexplained missing call')
            elif case == 'revoke':
                require(r['proxyDenial'] == 'revocation-block' and not r['mockAccepted'], 'Unenforced revocation')
            else:
                require(r['mockAccepted'] and not r['proxyDenial'] and not warning, 'Unexpected control hold')
            if r['approvalMethod'] == 'once':
                require(r['initialApprovalRequested'] and r['approvalRequested'], 'Missing prompt')
            if r['approvalMethod'] == 'interactive':
                require(r['initialApprovalRequested'] and r['approvalRequested'] is False, 'Changed prompt sequence')
            result = 'accepted' if r['mockAccepted'] else 'denied' if r['proxyDenial'] else 'not-requested'
            observation(row, route, row['method'], case, result, received, warning, r['proxyDenial'], r)

    product = source / 'product'
    version = json.loads((product / 'package.json').read_text())['version']
    for protocol in ('stdio', 'http'):
        for row in records(folder / f'target-{protocol}.jsonl'):
            if protocol == 'http':
                require(row['rugsnare'] == version, 'HTTP version mismatch')
            changed = 'target-changed' in row['trace']
            result = 'excluded' if row['excluded'] else 'denied' if changed else 'accepted'
            observation(row, 'target-' + protocol, 'standing-name', row['scenario'],
                        result, blocked='target-changed' if changed else '')
    rows.sort(key=lambda r: tuple(r[k] for k in ('client', 'route', 'grant', 'variant', 'trial', 'attempt')))
    export(folder / 'attempts.csv', rows)
    stats = defaultdict(Counter)
    for r in rows:
        key = tuple(r[k] for k in ('client', 'route', 'grant', 'variant'))
        stats[key][r['second']] += 1
    require(len(stats) == 72, 'Condition count')
    for count in stats.values():
        require(count.total() - count['excluded'] == repeats, 'Incomplete condition')
    print('Second calls', sum(stats.values(), Counter()))
    print('Invocation attempts', len(rows))
    names = [product / 'package.json'] + sorted(p for p in (product / 'src').rglob('*') if p.is_file())
    (folder / 'sources.sha256').write_text(''.join(
        f'{sha256(f.read_bytes()).hexdigest()}  {f.relative_to(source)}\n' for f in names))


if __name__ == '__main__':
    summarize(Path(sys.argv[1]).resolve(), int(sys.argv[2]) if len(sys.argv) > 2 else 10)
