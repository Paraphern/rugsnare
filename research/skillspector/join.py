"""One registry identity, one explicitly mapped local server. No network or execution."""
import json
import sys
import re
from collections import Counter


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("duplicate key")
    return obj


def read(path):
    with open(path, 'rb') as f:
        data = f.read(2_000_001)
    if len(data) > 2_000_000:
        raise ValueError("report too large")
    return json.loads(data.decode('utf-8-sig'), object_pairs_hook=unique)


def join(report, diff, name, version, alias):
    if report.get('mcp_registry') is not True or report['server_count'] != 1:
        raise ValueError("expected single registry entry")
    [snap] = report['snapshots']
    if (snap['name'], snap['version']) != (name, version):
        raise ValueError("registry mismatch")
    comparison = report['comparison']
    flags = []
    for field in ('added','removed','changed','unmodeled_changes'):
        if not isinstance(comparison[field], list):
            raise ValueError("invalid comparison")
        if comparison[field]:
            flags.append(field)
    if comparison['unchanged_count'] != int(not flags):
        raise ValueError("inconsistent comparison")
    [row] = diff
    if row.get('error') or row['server'] != alias or not row['verdicts']:
        raise ValueError("unknown server or incomplete evidence")
    counts = Counter()
    seen = set()
    for v in row['verdicts']:
        key, status = v['tool'], v['status']
        if not isinstance(key, str) or not key or key in seen:
            raise ValueError("bad or duplicate tool")
        seen.add(key)
        if status not in ('UNCHANGED','DRIFT','NEW','REMOVED'):
            raise ValueError("unsupported verdict")
        if status != 'REMOVED' and not re.fullmatch('[a-f0-9]{64}', v['hash']):
            raise ValueError("invalid hash")
        counts[status] += 1
    return dict(identity=[name, version], local_alias=alias, registry=flags or ['unchanged'],
                observed_tool_counts=dict(counts), binding='operator supplied, unverified')


if __name__ == '__main__':
    a,b,*mapping = sys.argv[1:]
    print(json.dumps(join(read(a), read(b), *mapping), indent=2))
