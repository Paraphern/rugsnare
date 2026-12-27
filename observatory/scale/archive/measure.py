"""Reproduce the fixed B-panel study from inert, per-field SHA-256 fingerprints."""
from pathlib import Path
from collections import Counter, defaultdict
from datetime import datetime
import json, csv, re, statistics, sys

FIELDS=['added','removed','modified','description','inputSchema','outputSchema']
HASH=re.compile(r'[a-f0-9]{64}')
def check(v):
    if not v:raise ValueError('invalid study input')
def lines(f):
    with f.open() as stream:
        for x in stream:yield json.loads(x)
def save(p,rows):
    with p.open('w',newline='',encoding='utf8') as f:
        w=csv.DictWriter(f,fieldnames=rows[0].keys(),lineterminator='\n')
        w.writeheader()
        w.writerows(rows)

def project(tools):
    check(tools and len(tools)<=10000 and all(len(t)==4 and all(HASH.fullmatch(k) for k in t) for t in tools))
    out={x[0]:tuple(x[1:]) for x in tools}
    check(len(out)==len(tools))
    return out

def compare(a,b):
    common=a.keys() & b.keys()
    diff=[k for k in common if a[k]!=b[k]]
    return [len(b.keys()-a.keys()),len(a.keys()-b.keys()),len(diff)]+[sum(a[k][i]!=b[k][i] for k in diff) for i in range(3)]

def kind(s):
    if not any(s):return 'same'
    if s[0]==s[1] and s[0]:return 'balanced_names'
    if s[0] or s[1]:return 'size_change'
    if sum(bool(x) for x in s[3:])>1:return 'multiple_fields'
    return FIELDS[next(i for i in range(3,6) if s[i])]

def describe(rows):
    changed=[r for r in rows if r['changed']]
    fixed=[r for r in changed if r['sameSize']]
    v=[r for r in rows if r['sameVersion']]
    ids=lambda rr:len({r['id'] for r in rr})
    return dict(pairs=len(rows),profiles=ids(rows),changed=len(changed),affected=ids(changed),
      unchangedCount=len(fixed),unchangedCountProfiles=ids(fixed),sameVersionPairs=len(v),
      sameVersionChanges=sum(r['changed'] for r in v),sameVersionAffected=ids([r for r in v if r['changed']]),
      equalSizeSameVersionChanges=sum(r['sameVersion'] for r in fixed),
      distinctTransitions=len({(r['id'],r['leftDigest'],r['rightDigest']) for r in changed}),
      shapes=dict(sorted(Counter(r['shape'] for r in changed).items())),
      byField={k:sum(r[k]>0 for r in rows) for k in FIELDS},
      toolEdits={k:sum(r[k] for r in rows) for k in FIELDS},
      indexed=dict(sorted(Counter(r['indexed'] for r in changed if 'indexed' in r).items())),
      archiveDisagreements=sum(r.get('digestDiff',r['changed'])!=r['changed'] for r in rows),
      medianHours=round(statistics.median(r['hours'] for r in rows),2) if rows else None)

def readall(path):
    panel={m['id']:m for m in json.loads((path/'roster.json').read_bytes())}
    check(list(panel)==['B%03d'%i for i in range(1,901)])
    daily=json.loads((path/'direct.json').read_bytes())
    check(daily['day']=='2026-12-27' and set(daily['members'])==set(panel))
    direct={}
    for i,rec in daily['members'].items():
        d=rec['last']
        check(not rec['error'] and d['id']==i and d['at'].startswith('2026-12-27T') and d['status']=='ok')
        tools=project([[x[k+'Hash'] for k in ('name','description','input','output')] for x in d['tools']])
        direct[i]=dict(at=d['at'],version=d['version'],protocol=d['protocol'],tools=tools,count=len(tools))
    catalogs={}
    source={}
    for day in ('20','21'):
        source[day]=set()
        for row in lines(path/f'archive-{day}.jsonl'):
            key=row['digest']
            data=project(row['tools'])
            check(key not in source[day] and (key not in catalogs or catalogs[key]==data))
            catalogs[key]=data
            source[day].add(key)
    obs=defaultdict(list)
    for x in lines(path/'observations.jsonl'):
        i=x['id']
        check(i in panel and x['day'] in source)
        if x['reason'] in ('ok','version','setup','protocol'):
            check(x['digest'] in source[x['day']] and len(catalogs[x['digest']])==x['count'])
            if x['reason']=='ok':check(x['version'] and x['profile'] and x['protocol'])
        check(not obs[i] or datetime.fromisoformat(x['at'])>datetime.fromisoformat(obs[i][-1]['at']))
        obs[i].append(x)
    check(set(obs)==set(panel))
    events={}
    for e in lines(path/'changes.jsonl'):
        k=(e['id'],e['day'],e['at'],e['left'],e['right'],e['lv'],e['rv'])
        check(k not in events)
        events[k]=e
    return panel,direct,catalogs,source,obs,events

def baseDiff(i,m,l,r,tools1,tools2):
    stats=compare(tools1,tools2)
    hours=(datetime.fromisoformat(r['at'])-datetime.fromisoformat(l['at'])).total_seconds()/3600
    check(hours>0 and l['count']+stats[0]-stats[1]==r['count'])
    return dict(id=i,registry=m['kind'],sector=m['sector'],before=l['at'],after=r['at'],hours=round(hours,4),
      leftVersion=l['version'],rightVersion=r['version'],sameVersion=int(l['version']==r['version']),
      leftCount=l['count'],rightCount=r['count'],sameSize=int(l['count']==r['count']),
      changed=int(any(stats)),shape=kind(stats),**dict(zip(FIELDS,stats)))

def pair(i,m,l,r,catalogs,events):
    a,b=l['digest'],r['digest']
    d=baseDiff(i,m,l,r,catalogs[a],catalogs[b])
    log=l['day']==r['day']
    exact=log and l['profile']==r['profile'] and l['protocol']==r['protocol']
    index=events.get((i,r['day'],r['at'],a,b,l['version'],r['version'])) if log else None
    status='no_difference' if not d['changed'] else 'unmatched'
    if index:
        status=('partial' if not index['full'] else
                'full_match' if index['stats']==[d[k] for k in FIELDS] else 'field_mismatch')
    return dict(**d,leftDigest=a,rightDigest=b,digestDiff=int(a!=b),leftEdition=l['day'],rightEdition=r['day'],
      leftObs=l['oid'],rightObs=r['oid'],sameLog=int(log),sameSetup=int(exact),sameProtocol=int(l['protocol']==r['protocol']),
      currentRecipe=int(l['match'] and r['match']),skippedAttempts=r['pos']-l['pos']-1,skippedValid=r['seq']-l['seq']-1,
      indexed=status,eventId=index['event'] if index else None,
      extrasChanged=int(l['extras']!=r['extras']) if l['extras'] and r['extras'] else None,
      extrasState=('unknown' if None in [l['extras'],r['extras']] else 'both' if l['extras'] and r['extras']
                   else 'empty' if l['extras']==r['extras']=='' else 'mixed'))

def totals(rows):
    s=describe(rows)
    return {k:s[k] for k in ['pairs','profiles','changed','affected','unchangedCount','sameVersionPairs','sameVersionChanges','sameVersionAffected']}

def analyze(path,dest):
    panel,direct,catalogs,source,obs,events=readall(path)
    groups=defaultdict(list)
    summary={}
    bridges=[]
    byid=[]
    allrows=[]
    for i,m in panel.items():
        valid=[]
        for pos,x in enumerate(obs[i]):
            if x['reason']=='ok':
                valid.append(dict(**x,pos=pos,seq=len(valid)))
        check(valid)
        memo={}
        def evaluate(l,r):
            k=(l['pos'],r['pos'])
            if k not in memo:memo[k]=pair(i,m,l,r,catalogs,events)
            return memo[k]
        strict=[]
        for l,r in zip(valid,valid[1:]):
            x=evaluate(l,r)
            groups['adjacent_valid'].append(x)
            if x['sameLog'] and x['sameProtocol'] and l['reduced']==r['reduced'] and not x['skippedAttempts']:
                groups['relaxed'].append(x)
            if x['sameSetup']:
                groups['same_setup_consecutive_valid'].append(x)
                if not x['skippedAttempts']:
                    groups['primary'].append(x)
                    strict.append(x)
                    if x['currentRecipe']:groups['primary_current_entry'].append(x)
            if not x['sameLog']:groups['different_log'].append(x)
        track=defaultdict(list)
        for r in valid:track[(r['profile'],r['protocol'])].append(r)
        same=[]
        for seq in track.values():
            for l,r in zip(seq,seq[1:]):
                x=evaluate(l,r)
                groups['stratified_with_log_boundaries'].append(x)
                if x['sameLog']:
                    same.append(x)
                    groups['stratified'].append(x)
                    if x['skippedValid']:groups['stratified_bridged'].append(x)
        if strict:groups['only_last_primary'].append(strict[-1])
        for x in memo.values():
            x['primary']=int(x['sameSetup'] and not x['skippedAttempts'])
            x['withinStratum']=int(any(x is z for z in same))
            allrows.append(x)
        l=[x for x in valid if x['match']][-1]
        r=direct[i]
        x=baseDiff(i,m,l,r,catalogs[l['digest']],r['tools'])
        x.update(leftDigest=l['digest'],rightDigest='direct',sameProtocol=int(l['protocol']==r['protocol']),
                 leftProtocol=l['protocol'],rightProtocol=r['protocol'],leftObs=l['oid'],edition=l['day'])
        bridges.append(x)
        byid.append(dict(id=i,package=m['name'],registry=m['kind'],repo=m['repo'],stars=m['stars'],sector=m['sector'],
             attempts=len(obs[i]),complete=sum(a['reason'] in ('ok','version','setup','protocol') for a in obs[i]),
             valid=len(valid),first=valid[0]['at'],last=valid[-1]['at'],profiles=len(track),versions=len({r['version'] for r in valid}),
             primary=len(strict),changes=sum(x['changed'] for x in strict),
             equalCount=sum(x['changed'] and x['sameSize'] for x in strict),
             sameVersion=sum(x['changed'] and x['sameVersion'] for x in strict),
             withinStrata=len(same),strataDiffs=sum(x['changed'] for x in same),
             archiveDirectEqual=int(not x['changed']),sameRelease=x['sameVersion'],sameProtocol=x['sameProtocol']))
    summary['inputs']=dict(profiles=len(panel),attempts=sum(map(len,obs.values())),
       reasons=dict(sorted(Counter(x['reason'] for rows in obs.values() for x in rows).items())),
       distinctCatalogs=len(catalogs),toolRecords=sum(map(len,catalogs.values())),
       overlappingCatalogs=len(source['20']&source['21']),eventRecords=len(events),directTools=sum(x['count'] for x in direct.values()))
    summary['comparisons']={key:describe(v) for key,v in groups.items()}
    summary['direct']={k:describe(rr) for k,rr in [
       ('all',bridges),('same_version',[r for r in bridges if r['sameVersion']]),
       ('different_version',[r for r in bridges if not r['sameVersion']]),
       ('same_version_protocol',[r for r in bridges if r['sameVersion'] and r['sameProtocol']]),
       ('protocol_switch_same_version',[r for r in bridges if r['sameVersion'] and not r['sameProtocol']])]}
    primary=groups['primary']
    change=[r for r in primary if r['changed']]
    summary['additional']=dict(extrasComparable=sum(r['extrasChanged'] is not None for r in primary),
          extrasState=dict(Counter(r['extrasState'] for r in primary)),
          extrasOnly=sum(r['extrasChanged']==1 and not r['changed'] for r in primary),
          withoutVersionChangeAndWithoutSizeChange=sum(r['sameVersion'] and r['sameSize'] for r in change),
          versionChangeWithoutCatalogChange=sum(not r['sameVersion'] and not r['changed'] for r in primary),
          affectedProfilesIfLastOnly=describe(groups['only_last_primary'])['affected'])
    sets=defaultdict(list)
    for r in primary:sets[r['id']].append(r)
    summary['additional']['equallyWeightedMean']=sum(sum(x['changed'] for x in rr)/len(rr) for rr in sets.values())/len(sets)
    summary['additional']['activeProfiles']=len(sets)
    no_count_signal={r['id'] for r in change}-{r['id'] for r in change if not r['sameSize']}
    summary['additional']['affectedWithNoCountSignal']=len(no_count_signal)
    summary['additional']['retainedTools']=sum(r['leftCount']-r['removed'] for r in primary)
    summary['additional']['profileWithMostPairs']=max(map(len,sets.values()))
    summary['additional']['differingHashSameCatalog']=sum(r['digestDiff'] and not r['changed'] for r in primary)
    sectors=[]
    for dim in ('registry','sector'):
        for name in sorted({m['kind' if dim=='registry' else dim] for m in panel.values()}):
            sectors.append(dict(group=dim,value=name,roster=sum(x[dim]==name for x in byid),
              **totals([x for x in primary if x[dim]==name])))
    windows=[]
    for layer in ('primary','stratified'):
        for reg in ('npm','pypi'):
            for tag in ('before','18-20'):
                rows=[x for x in groups[layer] if x['sameVersion'] and x['registry']==reg and
                      (('2026-12-18'<=x['after'][:10]<='2026-12-20') if tag=='18-20' else x['after'][:10]<'2026-12-18')]
                windows.append(dict(layer=layer,registry=reg,window=tag,**totals(rows),
                         **describe(rows)['byField']))
    summary['windows']=windows
    follow=[]
    lookup={(x['id'],x['at']):x for history in obs.values() for x in history}
    for x in groups['stratified']:
        if not (x['changed'] and x['sameVersion']):continue
        d=direct[x['id']]
        p=lookup[(x['id'],x['after'])]
        follow.append(dict(id=x['id'],registry=x['registry'],primary=x['primary'],left=x['before'],
          right=x['after'],version=x['rightVersion'],directVersion=d['version'],
          sameVersion=int(d['version']==x['rightVersion']),sameProtocol=int(d['protocol']==p['protocol']),
          result='right' if d['tools']==catalogs[x['rightDigest']] else
          'left' if d['tools']==catalogs[x['leftDigest']] else 'different'))
    dest.mkdir(parents=True,exist_ok=True)
    save(dest/'followup.csv',follow)
    summary['eligibility']=dict(noSecondValid=sum(x['valid']==1 for x in byid),
          noWithinLogStratum=sum(not x['withinStrata'] for x in byid),
          noPrimary=sum(not x['primary'] for x in byid))
    save(dest/'profiles.csv',byid)
    save(dest/'comparison.csv',allrows)
    save(dest/'primary.csv',primary)
    save(dest/'cross-source.csv',bridges)
    save(dest/'sectors.csv',sectors)
    save(dest/'windows.csv',windows)
    (dest/'summary.json').write_text(json.dumps(summary,indent=2,sort_keys=True)+'\n')
    return summary

if __name__=='__main__':
    s=analyze(Path(sys.argv[1]),Path(sys.argv[2]))
    print(s['comparisons']['primary'])
    print(s['direct']['all'])
