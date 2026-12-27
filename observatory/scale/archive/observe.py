"""Extract only fixed-panel facts. Do not retain free text or launch options."""
from pathlib import Path
import sys, json, re, hashlib, csv
from collections import Counter
from datetime import datetime
from extract import BASE, SOURCES, publish, check, links

def unique(pairs):
    check(len(dict(pairs)) == len(pairs))
    return dict(pairs)

def sha(x):
    return hashlib.sha256(json.dumps(x,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()

def verify_identity(root, roster, ids):
    for day in ('20','21'):
        seen=set()
        with publish(day,'servers',root) as f:
            for n,line in enumerate(f,1):
                row=json.loads(line)
                sid=row['id']
                if sid not in ids:continue
                m=roster[ids[sid]]
                check(sid not in seen and row['endpoint']==m['kind']+':'+m['name'] and
                      row['transport']=='stdio' and row['delisted'] is False)
                seen.add(sid)
        check(n==SOURCES[day]['servers']['rows'] and len(seen)==900)

def observation(r,day,m):
    launch=json.loads(r['launchJson'] or '{}',object_pairs_hook=unique)
    check(isinstance(launch,dict))
    ok=r['status']=='ok'
    d=r['toolSetDigest']
    if d:check(re.fullmatch(r'sha256-[a-zA-Z0-9+/]{43}=',d))
    v=r['packageVersion']
    if v:check(re.fullmatch(r'[A-Za-z0-9.+_:-]{1,128}',v))
    t=r['observedAt']
    check(t.endswith('Z') and datetime.fromisoformat(t).year==2026)
    p=r['protocolVersion']
    full=all(launch.get(k) for k in ('observer','image','imageTag','runtime','entry','network'))
    params=launch.get('supplied') or {}
    entry=('bin ' if m['kind']=='npm' else 'script ')+m['bin']
    matches=bool(full and launch['entry']==entry and (params.get('args') or [])==m['args']
                 and not params.get('runtime') and not params.get('env') and launch['network']=='no route out')
    reason=('failure' if not ok else 'empty' if not r['toolCount'] else 'digest' if not d
            else 'version' if not v else 'protocol' if not p else 'setup' if not full else 'ok')
    return dict(id=m['id'],day=day,oid=r['id'],at=t,reason=reason,count=r['toolCount'],digest=d,
                version=v,protocol=p,profile=sha(launch) if full else None,match=matches,
                reduced=sha({k:v for k,v in launch.items() if k not in ('observer','image')}) if full else None,
                extras=r.get('toolExtrasDigest'))

def getrows(root, ids, roster):
    rows=[]
    for day in ('20','21'):
        with publish(day,'package_observations',root) as f:
            for n,line in enumerate(f,1):
                rec=json.loads(line,object_pairs_hook=unique)
                sid=rec['serverId']
                if sid in ids:
                    rows.append(observation(rec,day,roster[ids[sid]]))
            check(n==SOURCES[day]['package_observations']['rows'])
    rows.sort(key=lambda r:(r['id'],datetime.fromisoformat(r['at'])))
    check(len({(r['day'],r['oid']) for r in rows})==len(rows))
    check(len({(r['id'],r['at']) for r in rows})==len(rows))
    check(set(r['id'] for r in rows if r['reason']=='ok' and r['match'])==set(ids.values()))
    return rows

def events(root, ids):
    for day in ('20','21'):
        with publish(day,'changes',root) as f:
            for n,line in enumerate(f,1):
                key=re.match(rb'^\{"id":\d+,"serverId":"([a-z0-9]{16})",',line)
                check(key)
                sid=key[1].decode()
                if sid not in ids:continue
                r=json.loads(line)
                data=json.loads(r['summaryJson'])
                c=Counter(k for t in data['modified'] for k in t['fields'])
                check(c.keys()<={'description','inputSchema','outputSchema'})
                yield dict(id=ids[sid],day=day,at=r['observedAt'],event=r['id'],
                           left=r['fromToolSetDigest'],right=r['toToolSetDigest'],
                           lv=r['fromPackageVersion'],rv=r['toPackageVersion'],
                           full=data['detail']=='full',stats=[len(data[x]) for x in ('added','removed','modified')]+
                           [c[k] for k in ('description','inputSchema','outputSchema')])
            check(n==SOURCES[day]['changes']['rows'])

def write(directory,name,rows):
    with (directory/name).open('w',encoding='utf8') as f:
        for x in rows:f.write(json.dumps(x,separators=(',',':'))+'\n')

if __name__=='__main__':
    root,output=sys.argv[1:3]
    roster={r['id']:r for i in range(6) for r in json.loads((BASE.parent/f'members-{i}.json').read_bytes())}
    ids=links()
    verify_identity(root,roster,ids)
    dest=Path(output)
    dest.mkdir(exist_ok=True)
    write(dest,'observations.jsonl',getrows(root,ids,roster))
    write(dest,'changes.jsonl',events(root,ids))
