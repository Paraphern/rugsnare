"""Verify repository identity and popularity for the qualification sample."""
import subprocess, json, time, re
from pathlib import Path
src=json.loads(Path(__file__).with_name('repositories.json').read_text())
assert len(src)==1200 and len(set(src.values()))==1200
items=list(src.items())
assert all(re.fullmatch(r'Q[0-9]{4}',key) and re.fullmatch(r'[a-z0-9._-]+/[a-z0-9._-]+',slug) for key,slug in items)
out={}
for i in range(0,len(items),25):
    lines=[]
    for key,slug in items[i:i+25]:
        owner,name=slug.split('/')
        lines.append(key+':repository(owner:"'+owner+'",name:"'+name+'"){id nameWithOwner stargazerCount isArchived isFork}')
    q='query { '+' '.join(lines)+' }'
    p=subprocess.run(['gh','api','graphql','-f','query='+q],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=40)
    data=json.loads(p.stdout)
    if any(e.get('type') in ['RATE_LIMITED','FORBIDDEN'] for e in data.get('errors',[])) or not data.get('data'):
        print('Unable to verify further rows.')
        break
    for key,_ in items[i:i+25]:
        r=data['data'].get(key)
        if r and re.fullmatch(r'[A-Za-z0-9._-]+/[A-Za-z0-9._-]+',r['nameWithOwner']) and type(r['stargazerCount']) is int:
            out[key]=r
    time.sleep(1.1)
print('GitHub metadata records',len(out))
Path('stars.json').write_text(json.dumps(out,separators=(',',':'))+'\n')
