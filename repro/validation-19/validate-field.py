"""Cross-check every supported input decision without resolving remote references."""
from collections import Counter
import json
from pathlib import Path
import sys
import jsonschema

counts = Counter()
for line in Path(sys.argv[1]).read_text().splitlines():
    split, old, new, checks = json.loads(line)
    for index, schema in enumerate((old, new), 1):
        known = [r for r in checks if r[index] != 'unknown']
        if not known:
            continue
        if not isinstance(schema, dict) or any(t in json.dumps(schema)
                                              for t in ('"$ref"', '"$dynamicRef"', '"$recursiveRef"')):
            raise ValueError('Unexpected supported schema or reference')
        dialect = schema.get('$schema', 'https://json-schema.org/draft/2020-12/schema')
        cls = {'https://json-schema.org/draft/2020-12/schema': jsonschema.Draft202012Validator,
               'http://json-schema.org/draft-07/schema#': jsonschema.Draft7Validator}[dialect]
        cls.check_schema(schema)
        check = cls(schema)
        for row in known:
            expected = 'accepted' if check.is_valid(row[0]) else 'rejected'
            if row[index] != expected:
                raise ValueError(f'Unexpected result on side {index} in {split}')
            counts[split, expected] += 1
if counts != {('evaluation', 'accepted'): 2831, ('evaluation', 'rejected'): 503,
              ('reference', 'accepted'): 7134, ('reference', 'rejected'): 896}:
    raise ValueError(f'Unexpected coverage {counts}')
for key, n in sorted(counts.items()):
    print(*key, n)
