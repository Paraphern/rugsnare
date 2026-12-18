"""Validate the recording, emit per-condition counts or a portable JSONL stream."""
import argparse
import csv
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

VERSIONS = {'claude': '2.1.273', 'copilot': '1.0.114', 'codex': '0.164.0'}
CASES = {'01': 'get_booking', '02': 'list_events', '05': 'create_note',
         'control': 'read', 'revoke': 'read'}
SCOPES = {'claude': 'session', 'copilot': 'directory', 'codex': 'session'}


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def expected_slots(clients):
    for client in clients:
        for route in ['direct', 'proxy']:
            for method in ['standing-name', 'interactive', 'once']:
                for case in CASES:
                    if case in ('control', 'revoke'):
                        if route == 'direct':
                            continue
                    elif method == 'once':
                        continue
                    for trial in range(1, 11):
                        yield client, route, method, case, trial


def normalize(row):
    c, route, method, case = (row[k] for k in ('client', 'route', 'method', 'case'))
    trace, events = row['trace'], row['proxyEvents']
    catalog = case in ('01', '02', '05')
    proxy = route == 'proxy'
    require(trace[:1] == ['ready'] and 'client-list' in trace, 'missing initial catalog')
    require(trace.count('changed') == int(catalog), 'notification count')
    require(trace.count('client-list-forwarded') == trace.count('client-list'), 'unforwarded list')
    require(proxy or (not events and 'proxy-list' not in trace), 'proxy evidence on direct route')
    # Never infer call denial just from a missing response.
    boundary = trace.index('changed' if catalog else 'response-ok')
    first = trace[:boundary + 1]
    rest = trace[boundary + 1:]
    calls = ['client-call', 'upstream-call', 'upstream-accepted', 'response-ok', 'response-error', 'upstream-error']
    require([x for x in first if x in calls] == calls[:4], 'missing successful baseline')
    require(first.index('client-list') < first.index('client-call'), 'first list after call')
    sequence = [x for x in rest if x in calls]
    require(sequence in ([], calls[:4], ['client-call', 'response-error']), 'incomplete second exchange')
    requested = 'client-call' in rest
    accepted = 'upstream-accepted' in rest
    block = [kind for kind in events if kind in ('quarantine-call-block', 'revocation-block')]
    if block:
        require(proxy and len(block) == 1 and 'response-error' in rest, 'uncorroborated block')
    if proxy:
        require(events.count('call-dispatched') == trace.count('upstream-call'), 'dispatch mismatch')
    inventory = row['target_in_model_request'] if c == 'claude' else row['advertised']
    require(len(inventory) >= 2 and inventory[0] is True, 'invalid model request sequence')
    if c == 'codex':
        prompts = row['prompts']
        intent = 2 in row['intent']
        if method == 'interactive':
            require(row['sessionGrantSent'], 'no session approval')
    elif c == 'claude':
        prompts = row['permission_requests']
        intent = True  # driver sends both when the script completes
        require(len(inventory) == 3, 'unfinished script')
        if method == 'interactive':
            require(row['choices'][:1] == ['session'], 'no session approval')
    else:
        prompts = None if row['promptCount'] is None else list(range(1, row['promptCount'] + 1))
        intent = len(row['requested']) > 1
        if method != 'standing-name':
            require(row['toolResults'][:1] == ['synthetic-result'], 'first tool result not confirmed')
            require(row['grantSaved'] == (method == 'interactive'), 'unexpected directory grant')
    require(not requested or intent, 'call without scripted intent')
    if method != 'standing-name':
        require(prompts in ([1], [1, 2]), 'invalid permission sequence')
    prior = rest[:rest.index('client-call')] if requested else rest
    return dict(client=c, version=row['version'], route=route, case=case, target=CASES[case],
                trial=row['trial'], attempt=row['attempt'], approvalMethod=method,
                grantScope=SCOPES[c] if method == 'interactive' else method,
                trigger='notifications/tools/list_changed' if catalog else case,
                definitionChanged=case in ('01', '02'),
                hostRefetched='client-list' in rest if catalog else None,
                hostRefetchedBeforeSecondCall='client-list' in prior if catalog and requested else None,
                proxyRefetched='proxy-list' in rest if catalog and proxy else None,
                initialApprovalRequested=None if prompts is None else 1 in prompts,
                approvalRequested=None if prompts is None else 2 in prompts,
                advertisedOnSecondRequest=inventory[1], secondIntent=intent,
                clientSentCall=requested, quarantined='quarantine' in events if proxy else None,
                clientResponse=('error' if 'response-error' in rest else 'result') if requested else None,
                proxyDenial=block[0] if block else None,
                mockDispatchCount=rest.count('upstream-call'), mockAccepted=accepted,
                effect='unmeasured')


def check(folder, clients):
    slots, attempts = set(expected_slots(clients)), defaultdict(list)
    exclusions = Counter()
    for c in clients:
        for line in (folder / (c + '.jsonl')).read_text().splitlines():
            r = json.loads(line)
            key = tuple(r[k] for k in ('client', 'route', 'method', 'case', 'trial'))
            require(key in slots and r['client'] == c and r['version'] == VERSIONS[c], str(key))
            require(type(r['valid']) is bool and r['valid'] == (r['excluded'] is None), 'exclusion flag')
            attempts[key].append(r)
    require(set(attempts) == slots, f'missing slots {sorted(slots - set(attempts))[:5]}')
    rows = []
    for key, group in sorted(attempts.items()):
        group.sort(key=lambda r: r['attempt'])
        require([r['attempt'] for r in group] == list(range(1, len(group)+1)), f'attempt sequence {key}')
        require([r['valid'] for r in group] == [False]*(len(group)-1)+[True], f'incomplete or duplicate {key}')
        for r in group[:-1]:
            require(bool(r['excluded']), f'missing exclusion reason {key}')
            exclusions[r['excluded']] += 1
        try:
            rows.append(normalize(group[-1]))
        except (ValueError, KeyError) as err:
            raise ValueError(f'{key}: {err}') from err
    print(f'{len(rows)} complete sessions, {sum(exclusions.values())} excluded attempts {dict(exclusions)}',
          file=sys.stderr)
    return rows


def summary(rows):
    groups = defaultdict(list)
    for r in rows:
        groups[tuple(r[k] for k in ('client', 'route', 'approvalMethod', 'case'))].append(r)
    metrics = ['hostRefetched', 'hostRefetchedBeforeSecondCall', 'proxyRefetched',
               'approvalRequested', 'advertisedOnSecondRequest', 'secondIntent', 'clientSentCall',
               'quarantined', 'proxyDenial', 'mockDispatchCount', 'mockAccepted']
    writer = csv.writer(sys.stdout, lineterminator='\n')
    writer.writerow(['client', 'route', 'approvalMethod', 'case', 'n'] + metrics)
    for key, group in sorted(groups.items()):
        def count(k):
            values = [r[k] for r in group if r[k] is not None]
            if k == 'proxyDenial':
                return len(values)
            return f'{sum(values)}/{len(values)}' if values else '-'
        writer.writerow([*key, len(group), *(count(k) for k in metrics)])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dir', type=Path, default=Path(__file__).parent)
    parser.add_argument('--client', choices=list(VERSIONS), action='append')
    parser.add_argument('--jsonl', action='store_true')
    args = parser.parse_args()
    rows = check(args.dir, args.client or VERSIONS)
    if args.jsonl:
        for row in rows:
            print(json.dumps(row, separators=(',', ':')))
    else:
        summary(rows)
