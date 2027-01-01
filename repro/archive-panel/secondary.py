"""Panel coverage and independent package counts. Read static, verified archives only."""
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
import csv
import gzip
import hashlib
import io
import json
import re
from check import check, require

FEED = 'stdio_sandbox'
CHANNELS = {'declared','npm_latest','pypi_latest'}
INITIAL = '2026-10-23'


def coverage(state, routes):
    """Explain who supplied pairs without treating cached values as observations."""
    dates = state['history']
    end = datetime.fromisoformat(dates[-1]['at'])
    classes = defaultdict(list)
    age = {}
    for key, route in sorted(routes.items()):
        member = state['members'][key]
        if route['sdw']:
            label = 'release_archive'
        else:
            flags = [d['by_member'][key] for d in dates]
            if any(f in ('changed','unchanged') for f in flags):
                label = 'comparable'
            elif 'boundary' in flags:
                label = 'boundary_only'
            elif any(f not in ('seed','carried') for f in flags):
                label = 'incomplete'
            else:
                label = 'single_reading'
            if member['last'] and flags[-1] in ('seed','carried','changed','unchanged','boundary'):
                age[key] = round((end-datetime.fromisoformat(member['last']['at'])).total_seconds()/3600, 3)
        # The release track has its own time base and can never supply a daily pair.
        classes[label].append(key)
    require(len(routes)==sum(map(len,classes.values())), 'coverage denominator')
    return dict(as_of=dates[-1]['at'], groups=dict(classes), hours_since_reading=age)


def registry(routes, normalize):
    ids={}
    for m in check()[0]:
        key=m['id']
        r=routes[key]
        if r['kind'] not in ('npm','pypi'):
            continue
        name=normalize(r['kind']+':'+m['member'])
        require(hashlib.sha256(name.encode()).hexdigest()==r['endpoint_hash'] and name not in ids, 'route')
        ids[name]=key
    return ids


def read_day(root, meta, ids, normalize):
    issue=meta['day']
    day=date.fromisoformat(issue)
    require(issue==day.isoformat() and meta['path']==day.strftime('stdio_sandbox/daily/%Y/%m/%Y-%m-%d.csv.gz'),'path mismatch')
    p=root/(issue+'.csv.gz')
    require(p.stat().st_size==int(meta['bytes'])<=8*1024**2,'length mismatch')
    data=p.read_bytes()
    require(hashlib.sha256(data).hexdigest()==meta['sha256'],'archive checksum')
    with gzip.open(io.BytesIO(data)) as f:
        buf=f.read(32*1024**2+1)
    require(len(buf)<=32*1024**2,'CSV limit')
    source=csv.DictReader(io.StringIO(buf.decode('utf-8-sig')))
    rows=[]
    n=0
    for n,r in enumerate(source,1):
        kind=r['registry_type']
        key=ids.get(normalize(kind+':'+r['ident']))
        if not key:
            continue
        t=datetime.fromisoformat(r['observed_at'])
        require(t.tzinfo and t.astimezone(timezone.utc).date()==day,'observation date')
        stamp=t.astimezone(timezone.utc).isoformat().replace('+00:00','Z')
        v=r['tool_count']
        require(not v or (r['outcome']=='ok' and r['reached_level']=='2' and v.isdecimal()),'bad count')
        channels=r['sources'].split(';')
        require(set(channels)<={'declared',kind+'_latest'} and len(channels)==len(set(channels)),'unknown channel')
        rows.append([key,stamp,r['version'],int(v) if v else None,r['runner_version'],';'.join(sorted(channels))])
    require(n==int(meta['rows']),'incomplete source')
    return rows


def compare(rows):
    """Return unique pairs. An invalid observation breaks that channel's series."""
    tail, pairs = {}, {}
    for k,t,v,count,runner,sources in sorted(rows,key=lambda x:(datetime.fromisoformat(x[1]),x[0])):
        at=datetime.fromisoformat(t)
        require(at.tzinfo and set(sources.split(';'))<=CHANNELS,'invalid observation')
        for channel in sources.split(';'):
            key=(k,channel)
            prev=tail.get(key)
            tail[key]=(t,v,count,runner)
            if not prev:
                continue
            before,old,n,engine=prev
            require(datetime.fromisoformat(before)<at,'ambiguous channel timestamp')
            if not (v and old and runner and engine==runner and n is not None and count is not None):
                continue
            identity=(k,before,t)
            pair=pairs.setdefault(identity,dict(id=k,before=before,after=t,old=old,new=v,left=n,right=count,
                                               runner=runner,channels=[]))
            require((old,v,n,count,runner)==(pair['old'],pair['new'],pair['left'],pair['right'],pair['runner']),
                    'channel conflict')
            pair['channels'].append(channel)
    return list(pairs.values())


def totals(rows,pairs):
    return dict(records=len(rows),members=len({r[0] for r in rows}),
                counted=len({r[0] for r in rows if r[3] is not None}),
                paired=len({p['id'] for p in pairs}),pairs=len(pairs),
                size_changes=sum(p['left']!=p['right'] for p in pairs),
                affected=len({p['id'] for p in pairs if p['left']!=p['right']}))


def rows_hash(rows):
    return hashlib.sha256(json.dumps(rows,ensure_ascii=True,separators=(',',':')).encode()).hexdigest()


def ingest(previous,root,revision,ids,normalize):
    """Use a pinned MANIFEST.csv, plus only the new daily .csv.gz files."""
    require(re.fullmatch(r'[0-9a-f]{40}',revision or ''),'manifest revision')
    with (root/'MANIFEST.csv').open(encoding='utf-8-sig',newline='') as f:
        entries=[m for m in csv.DictReader(f) if m['dataset']==FEED and m['day']>=INITIAL]
    manifest={m['day']:m for m in entries}
    require(len(manifest)==len(entries) and INITIAL in manifest,'duplicate or missing day')
    saved=previous.get('files',{})
    require(all(manifest.get(k,{}).get('sha256')==v for k,v in saved.items()),'revised archive')
    days=sorted(manifest)
    require(days==[(date.fromisoformat(INITIAL)+timedelta(days=i)).isoformat() for i in range(len(days))],
            'missing publication')
    require(sorted(saved)==days[:len(saved)],'replay needed')
    rows=previous.get('rows',[]).copy()
    if previous:
        require(previous['digest']==rows_hash(rows) and previous['through']==max(saved), 'prior count records')
        require(previous['totals']==totals(rows,compare(rows)), 'prior count totals')
    additions=days[len(saved):]
    for day in additions:
        rows.extend(read_day(root,manifest[day],ids,normalize))
    pairs=compare(rows)
    changes=[p for p in pairs if p['left']!=p['right'] and p['after'][:10] in additions] if saved else []
    return dict(revision=revision,through=days[-1],files={day:manifest[day]['sha256'] for day in days},
                rows=rows,digest=rows_hash(rows),totals=totals(rows,pairs),new_days=additions if saved else [],new_size_changes=changes)


def supplement(state,routes,root,revision,normalize):
    research=state.setdefault('research',{})
    research['coverage_v1']=coverage(state,routes)
    key='secondary_counts_v1'
    if root is None:
        require(not revision,'counts directory required')
        return dict(checked=False)
    result=ingest(research.get(key,{}),root,revision,registry(routes,normalize),normalize)
    research[key]=result
    return dict(checked=True,**{k:result[k] for k in ('through','totals','new_days','new_size_changes')})
