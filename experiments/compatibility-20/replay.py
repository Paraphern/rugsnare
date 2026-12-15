"""Compare the original sample identities with the expanded run, without storing payloads."""
import collections, json, sys

def load(path):
    out={}
    for line in open(path):
        row=json.loads(line)
        for tool,args,status in row['samples']:
            key=(row['a'],row['b'],tool,json.dumps(args,sort_keys=True))
            assert key not in out
            out[key]=status
    return out

old,new=map(load,sys.argv[1:])
assert len(old)==2516 and old.keys()<=new.keys()
assert all(new[key]==value for key,value in old.items() if value!='unknown')
print('fixed sample',collections.Counter(new[k] for k in old))
print('resolved',collections.Counter((k[0],new[k]) for k,v in old.items() if v=='unknown'))
print('additional',collections.Counter(new[k] for k in new.keys()-old.keys()))
