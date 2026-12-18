"""Optional independent check of output-only nullable rewrites. No network or servers."""
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path
from jsonschema import Draft7Validator

if not __debug__:
    raise SystemExit("Run without -O so checks are enabled.")
root = Path(sys.argv[1]) / 'export-atr727'
results = Path(sys.argv[2])
def verified(path, digest):
    raw = path.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == digest, path
    return json.loads(raw)

manifest = verified(root / 'manifest.json',
                    '59f353c5df1745f823c5b8e1b99b5bbe5fdb3fa97906064d907d827eaae13b95')
index = {f['id']: f for f in manifest['fixtures']}
pairs = {p['pair_id']: p for p in manifest['pairs']}

def listing(fixture_id):
    f = index[fixture_id]
    obj = verified(root / f['file'], f['sha256'])
    return {t['name']: t for t in obj['result']['tools']}

def ordered(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=False)

def nullable_changes(a, b, path=()):
    """Accept only exact type-array to two bare type branches, or the reverse."""
    if ordered(a) == ordered(b):
        return []
    if not isinstance(a, dict) or not isinstance(b, dict):
        raise ValueError(path)
    a, b = a.copy(), b.copy()
    changes = []
    for left, right in ((a,b),(b,a)):
        types = left.get('type')
        if (isinstance(types, list) and len(types) == 2 and types[1] == 'null'
                and types[0] in ('string','number','integer','array','object','boolean')
                and 'type' not in right and 'anyOf' not in left
                and right.get('anyOf') == [{'type': t} for t in types]):
            changes.append((path, {'type': left.pop('type')}, {'anyOf': right.pop('anyOf')}))
            break
    if a.keys() != b.keys():
        raise ValueError(path)
    for k in sorted(a):
        if ordered(a[k]) == ordered(b[k]):
            continue
        if k == 'properties' and a[k].keys() == b[k].keys():
            for n in sorted(a[k]):
                changes.extend(nullable_changes(a[k][n], b[k][n], path+(k,n)))
        elif k == 'items':
            changes.extend(nullable_changes(a[k], b[k], path+(k,)))
        elif k in ('anyOf','oneOf','allOf') and len(a[k]) == len(b[k]):
            for i,(x,y) in enumerate(zip(a[k],b[k])):
                changes.extend(nullable_changes(x,y,path+(k,i)))
        else:
            raise ValueError(path+(k,))
    return changes

cases = [None, False, True, 0, 1, -2, 0.25, '', 'abc', [], [1], {}, {'x':1}]
def probe(schema):
    # These are generated, standalone type fragments. No references are resolved.
    validator = Draft7Validator(schema)
    return [validator.is_valid(x) for x in cases]

found, fields, accepted = [], Counter(), 0
for line in (results / 'changes.jsonl').read_text(encoding='utf-8').splitlines():
    row = json.loads(line)
    candidates = [e[0] for e in row['changes'] if e[2] == 'BREAKING' and e[3] == ['outputSchema']]
    if not candidates:
        continue
    pid = row['pair_id']
    old, new = (listing(pairs[pid][key]) for key in ('from','to'))
    for name in candidates:
        a, b = old[name].copy(), new[name].copy()
        x, y = a.pop('outputSchema'), b.pop('outputSchema')
        assert ordered(a) == ordered(b)
        try:
            edits = nullable_changes(x,y)
        except ValueError:
            continue
        assert edits
        for path, array_form, branches in edits:
            l, r = probe(array_form), probe(branches)
            assert l == r and any(l) and not all(l), (pid, name, path)
            accepted += sum(l)
            fields[array_form['type'][0]] += 1
        found.append({'pair_id':pid, 'tool':name})
assert found == json.loads((results / 'nullable-only.json').read_bytes())
assert probe({'type':'string'}) != probe({'type':['string','null']})
print(json.dumps(dict(tool_comparisons=len(found), distinct_names=len({r['tool'] for r in found}),
                      fields_by_type=dict(fields), locations=sum(fields.values()), values_per_location=len(cases),
                      comparisons=sum(fields.values())*len(cases), both_accept=accepted,
                      both_reject=sum(fields.values())*len(cases)-accepted, disagree=0), indent=2))
