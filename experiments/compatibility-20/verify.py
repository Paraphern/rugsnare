import json,sys,collections
from jsonschema.validators import validator_for
from referencing import Registry
def schemas(f):
    with open('../../audits/drift-watch/pins/'+f) as src:
        tools=next(iter(json.load(src)['servers'].values()))['tools']
    checks={}
    for name,t in tools.items():
        s=t['inputSchema']
        cls=validator_for(s)
        cls.check_schema(s)
        checks[name]=cls(s,registry=Registry())
    return checks
tot=collections.Counter()
rows=[]
for line in sys.stdin:
    row=json.loads(line)
    before,after=map(schemas,[row['a'],row['b']])
    counts=collections.Counter()
    for name,args,result in row.pop('samples'):
        assert before[name].is_valid(args), (row['a'],name)
        counts[result]+=1
        if name not in after:
            assert result=='absent'
            continue
        valid=after[name].is_valid(args)
        if result=='unknown': counts['unknown_valid' if valid else 'unknown_invalid']+=1
        if result=='rejected' and any(e.validator=='minLength' and e.instance=='' for e in after[name].iter_errors(args)): counts['empty_string']+=1
        if result!='unknown':
            counts['valid' if valid else 'invalid']+=1
            counts['fp']+=int(valid and result=='rejected')
            counts['fn']+=int(not valid and result=='accepted')
    row.update(counts)
    tot.update({k:v for k,v in row.items() if isinstance(v,int)})
    rows.append(row)
assert len(rows)==20
print(json.dumps(dict(rows=rows,totals=tot),indent=2))
