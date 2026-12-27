"""Replay signed public metadata locally. No installation, network, or MCP client."""
import argparse
from secondary import supplement
import base64
from collections import Counter
import csv
from datetime import datetime, timedelta, timezone
import gzip
import hashlib
import json
from pathlib import Path
import re

from check import check, require
from documented import fingerprint
from study import calculate, PRESENT

HERE = Path(__file__).resolve().parent
ROUTES = 'd12afd2657ee07abfefcee792809984fd573f1517d7db39873ff3308342b897e'
DOCS = 'f055344e050c361b1704700e0cef36366e01aa39eee8209601bd44a17965d037'
ISSUER = 'did:key:z6Mko1qrqDuDGZmbYanhUTadkRZ5JUWPfY7mUnZVcjPaVc3u'
PUBLIC = bytes.fromhex('7f3650c327e3d00b6a77117e9714b829a6c1b42a364c38420ae363a3e0bad1c4')
METHOD = 'MTL/1 tool-set digest (sha256-<base64>)'
SDW = {'A034', 'A061', 'A075', 'A090'}
FORMAT = 'rugsnare.watch/1'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def blob(data):
    return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()


def unique(pairs):
    require(len(pairs) == len(dict(pairs)), 'duplicate JSON key')
    return dict(pairs)


def parse(data):
    return json.loads(data, object_pairs_hook=unique)


def packed(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


def utc(t):
    require(isinstance(t, str) and t.endswith('Z'), 'UTC timestamp required')
    return datetime.fromisoformat(t)


def fixed(name, expected):
    data = (HERE/name).read_bytes().replace(b'\r\n', b'\n')
    require(sha(data) == expected, 'registry changed')
    return data


def roster():
    members, _ = check()
    rows = list(csv.DictReader(fixed('routes.csv', ROUTES).decode().splitlines()))
    require([r['id'] for r in rows] == [r['id'] for r in members], 'roster mismatch')
    require(len({r['endpoint_hash'] for r in rows}) == 100, 'duplicate identity')
    require({r['id'] for r in rows if r['sdw']} == SDW, 'fallback set')
    require(len({r['identity'] for r in rows if r['identity']}) == 96, 'archive IDs')
    return {r['id']:r for r in rows}


def normalized(s):
    if s.startswith('pypi:'):
        return 'pypi:' + re.sub(r'[-_.]+', '-', s[5:].lower())
    return s


def verify(record):
    # This profile of the signed headers uses only ASCII keys and safe integers.
    # Reject anything outside that subset of JCS, including floats.
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    def allowed(v):
        if type(v) is dict:
            return all(k.isascii() and allowed(x) for k,x in v.items())
        if type(v) is list:
            return all(allowed(x) for x in v)
        return v is None or type(v) in (str, bool) or (type(v) is int and abs(v) < 2**53)
    require(allowed(record) and record['log'] == ISSUER, 'unrecognized issuer or header')
    sig = record['signature']
    require(sig['alg'] == 'Ed25519' and sig['verificationMethod'] == ISSUER+'#'+ISSUER[8:], 'wrong method')
    public = Ed25519PublicKey.from_public_bytes(PUBLIC)
    public.verify(base64.b64decode(sig['value']+'==', altchars=b'-_', validate=True),
                  packed({k:v for k,v in record.items() if k != 'signature'}))


def digest(v):
    require(v.startswith('sha256-') and len(base64.b64decode(v[7:], validate=True)) == 32, 'digest')
    return v


def load_day(path, routes):
    lookup = {r['endpoint_hash']:k for k,r in routes.items()}
    require(path.stat().st_size <= 96*1024**2, 'oversize archive')
    with gzip.open(path) as f:
        header = parse(f.readline(262144))
        verify(header)
        verify(header['treeHead'])
        when = utc(header['createdAt'])
        require(header['type'] == 'histor.baseline/v1' and header['digest'] == METHOD, 'method change')
        require(utc(header['treeHead']['timestamp']) <= when <= datetime.now(timezone.utc)+timedelta(minutes=10), 'archive time')
        require(0 < header['rowsBytes'] <= 256*1024**2, 'archive length')
        body = f.read(header['rowsBytes']+1)
    require(len(body) == header['rowsBytes'] and sha(body) == header['rowsSha256'], 'payload checksum')
    lines = body.splitlines()
    require(len(lines) == header['rows'], 'row count')
    day = when.date().isoformat()
    result = {}
    counters = {}
    seen = set()
    for line in lines:
        require(len(line) <= 2**21, 'oversize row')
        x = parse(line)
        key = lookup.get(sha(normalized(x['endpoint']).encode()))
        if not key:
            continue
        require(key not in seen, 'ambiguous package')
        seen.add(key)
        if key in SDW:
            # Newly available routes require identity review before switching.
            result[key] = {'review':'new_provider'}
            continue
        if x['id'] != routes[key]['identity']:
            result[key] = {'review':'identity_changed'}
            continue
        if not x.get('lastObserved') or not x.get('toolSetDigest') or not x.get('toolCount'):
            result[key] = {'review':'incomplete'}
            continue
        require(utc(x['lastObserved']) <= when and type(x['toolCount']) is int and x['toolCount'] > 0, 'observation')
        source = x.get('log', 'current')
        require(source in ('current','predecessor'), 'new log')
        obs = dict(at=x['lastObserved'], size=x['toolCount'], digest=digest(x['toolSetDigest']),
                   origin=source, setup=sha(packed(x.get('pins', []))))
        if 'annotationsDigest' in x:
            val = x['annotationsDigest']
            obs['ann'] = None if val is None else digest(val)
        result[key] = obs
        if type(x.get('changes')) is int and x['changes'] >= 0:
            counters[key]=x['changes']
    return dict(day=day, at=header['createdAt'], rows=header['rows'], sha256=sha(path.read_bytes()),
                body=header['rowsSha256'], tree=header['treeHead']['treeSize'], source_counts=counters, data=result)


def blank(routes):
    return dict(format=FORMAT, routes=ROUTES, issues=[], sources={}, history=[],
                members={k:dict(first=None, last=None, status='awaiting', steps=0, changes=0,
                                fixed=0, boundaries=0) for k in routes})


def record(slot, incoming, issue):
    if incoming is None or 'review' in incoming:
        slot['status'] = 'missing' if incoming is None else incoming['review']
        return
    prev = slot['last']
    now = utc(incoming['at'])
    if prev:
        before = utc(prev['at'])
        if now < before:
            slot['status'] = 'older'
            return
        if now == before:
            fields = ('origin','setup','digest','size')
            require(all(incoming[k] == prev[k] for k in fields), 'conflicting observation')
            if 'ann' in incoming and 'ann' in prev:
                require(incoming['ann'] == prev['ann'], 'annotation conflict')
            if 'ann' in incoming and 'ann' not in prev:
                slot['last'] = {**prev, 'ann': incoming['ann']}
            slot['status'] = 'carried'
            return
    if not prev:
        slot['status'] = 'seed'
        slot['first'] = incoming
    elif (prev['origin'],prev['setup']) != (incoming['origin'],incoming['setup']):
        slot['status'] = 'boundary'
        slot['boundaries'] += 1
        slot['segment'] = incoming
    else:
        different = prev['digest'] != incoming['digest']
        same = prev['size'] == incoming['size']
        require(different or same, 'tool count inconsistent with digest')
        slot['steps'] += 1
        slot['changes'] += int(different)
        slot['fixed'] += int(different and same)
        slot['status'] = 'changed' if different else 'unchanged'
        annotation = ('ann' in prev and 'ann' in incoming and incoming['ann'] != prev['ann'])
        if different or annotation:
            slot.setdefault('events', []).append(dict(issue=issue, before=prev, after=incoming,
                catalog=different, annotation=annotation, constant_size=same,
                matches_start=incoming['digest']==slot.get('segment',slot['first'])['digest']))
    slot['last'] = incoming


def update(state, batch):
    issue = batch['day']
    prior = state['history']
    if prior and issue <= prior[-1]['day']:
        require(any(h['day']==issue and h['body']==batch['body'] and h['at']==batch['at'] and h['tree']==batch['tree'] for h in prior), 'stale or conflicting publication')
        return False
    if prior:
        require(batch['tree'] >= prior[-1]['tree'], 'tree size regressed')
    meta = {k:v for k,v in batch.items() if k != 'data'}
    meta['gap_days'] = (utc(meta['at']).date()-utc(prior[-1]['at']).date()).days-1 if prior else 0
    meta['review'] = sorted(k for k in SDW if k in batch['data'])
    statuses = Counter()
    meta['steps'] = []
    meta['by_member'] = {}
    for key, slot in state['members'].items():
        if key in SDW:
            continue
        prev = slot['last']
        record(slot,batch['data'].get(key),issue)
        if slot['status'] in ('changed','unchanged','boundary'):
            curr = slot['last']
            anchor = slot.get('segment',slot['first'])
            meta['steps'].append(dict(id=key, status=slot['status'], before=prev, after=curr,
                                      start=anchor['digest'], versus_start=anchor['digest']!=curr['digest']))
        meta['by_member'][key] = slot['status']
        statuses[slot['status']] += 1
    meta['status'] = dict(statuses)
    require(sum(statuses.values()) == 96, 'missing route')
    prior.append(meta)
    return True


def sdw_update(state, routes, root, current_blob):
    """Only permit SHA-256 verified static fixtures with fixed identity."""
    prev = state['sources'].get('sdw')
    if not root:
        matched = bool(prev and current_blob and prev['blob']==current_blob)
        for k in SDW:
            state['members'][k]['status'] = 'no_new_release' if matched else 'check_required'
        return
    raw = (root/'manifest.json').read_bytes()
    require(current_blob and blob(raw)==current_blob, 'unverified SDW manifest')
    if prev and current_blob == prev['blob']:
        return sdw_update(state, routes, None, current_blob)
    fixtures = parse(raw)['fixtures']
    for k in sorted(SDW):
        slot = state['members'][k]
        prior = slot['last']
        items = [x for x in fixtures if x['source']['ecosystem']+':'+x['source']['package']==routes[k]['sdw']]
        require(items, 'SDW member missing')
        items.sort(key=lambda x:utc(x['source']['published']))
        if prior:
            require(any(x['sha256']==prior['file'] and x['source']['version']==prior['version']
                        and x['source']['published']==prior['at'] for x in items),'SDW history changed')
        slot['status'] = 'no_new_release'
        for x in items:
            src = x['source']
            if prior and utc(src['published']) <= utc(prior['at']):
                continue
            path = (root/x['file']).resolve()
            require(path.is_relative_to((root/'fixtures').resolve()) and path.suffix=='.json','fixture path')
            raw_fixture = path.read_bytes()
            require(sha(raw_fixture)==x['sha256'], 'fixture checksum')
            tools = parse(raw_fixture)['result']['tools']
            require(tools and len(tools)==len({t['name'] for t in tools}), 'empty or duplicate tools')
            fields = [{f:t[f] for f in ('name','description','inputSchema','outputSchema')
                       if f!='outputSchema' or t.get(f) is not None} for t in tools]
            d = 'sha256-'+base64.b64encode(hashlib.sha256(packed(sorted(fields,key=lambda r:r['name']))).digest()).decode()
            require(x['protocolVersion'], 'missing protocol')
            row = dict(at=src['published'], size=len(tools), digest=d, origin='sdw',
                       setup=x['protocolVersion'], version=src['version'], file=x['sha256'])
            if prior:
                record(slot,row,current_blob)
            else:
                if slot['last'] is None or slot['last']['setup']!=row['setup']:
                    slot['first'] = row
                slot.update(last=row,status='archive_seed')
    state['sources']['sdw'] = dict(blob=current_blob,sha256=sha(raw))


def doc_update(state, folder):
    refs = parse(fixed('doc-sources.json',DOCS))
    for ref in refs:
        key = ref['id']
        slot = state['members'][key]
        slot['doc_status'] = 'unavailable'
        if folder is None or not (folder/key).is_file():
            continue
        data = (folder/key).read_bytes()
        try:
            new = fingerprint(key,data.decode())
        except (ValueError,KeyError,TypeError,IndexError):
            slot['doc_status'] = 'format_review'
            continue
        prior = slot.get('documentation')
        new.update(blob=blob(data))
        slot['doc_status'] = ('baseline' if not prior else 'same_doc' if new['sha256']==prior['sha256'] else 'doc_change')
        if slot['doc_status']=='doc_change':
            slot.setdefault('doc_changes',[]).append({'before':prior, 'after':new,'as_of':state['checked']})
        slot['documentation'] = new


def summary(state):
    group = [v for k,v in state['members'].items() if k not in SDW]
    last = state['history'][-1]
    valid = [v for k,v in state['members'].items() if k not in SDW and v['last'] and
             ('by_member' not in last or last['by_member'][k] in PRESENT)]
    dates = [utc(x['last']['at']) for x in valid]
    actions = [step for h in state['history'] for step in h['steps']]
    paired = [s for s in actions if s['status']!='boundary']
    require(len(paired)==sum(s['steps'] for s in group), 'interval accounting')
    require(sum(s['status']=='changed' for s in actions)==sum(s['changes'] for s in group), 'change accounting')
    return dict(enrolled=len(state['members']), archive_day=last['day'],
        boundaries=len(actions)-len(paired), advanced=len(actions),
        carried=sum(h['status'].get('carried',0) for h in state['history']),
        annotation_pairs=sum('ann' in s['before'] and 'ann' in s['after'] for s in paired),
        annotations=sum(e['annotation'] for s in group for e in s.get('events',[])),
        daily_latest=last['status'], seen=sum(s['steps']>0 for s in group),
        ever=sum(s['changes']>0 for s in group), steps=sum(s['steps'] for s in group),
        changes=sum(s['changes'] for s in group),same_size=sum(s['fixed'] for s in group),
        within_24h=sum(utc(last['at'])-t<=timedelta(hours=24) for t in dates),
        within_7d=sum(utc(last['at'])-t<=timedelta(days=7) for t in dates),
        predecessor=sum(bool(s['last'] and s['last']['origin']=='predecessor') for s in valid),
        sdw_status=dict(Counter(state['members'][k]['status'] for k in SDW)))


def restore_coverage(state, routes, batches):
    # The first monitor did not store per-ID status for each publication.
    # Require exact source replay, never infer missing IDs from totals.
    previous = state['history']
    if not previous or all('by_member' in d for d in previous):
        return
    replay=blank(routes)
    for batch in batches:
        if batch['day']<=previous[-1]['day']:
            update(replay,batch)
    clean=[{k:v for k,v in day.items() if k not in ('by_member','source_counts')} for day in replay['history']]
    require(clean==previous, 'supply every original signed day for one-time coverage replay')
    for key in routes.keys()-SDW:
        for field in ('first','last','steps','changes','fixed','boundaries','events','segment'):
            require(state['members'][key].get(field)==replay['members'][key].get(field),'seed drift')
    state['history']=replay['history']


def attach(state, routes):
    metrics=calculate(state,routes)
    state.setdefault('research',{})['observations_v2']=metrics
    return metrics


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--previous', type=Path)
    p.add_argument('--counts', type=Path)
    p.add_argument('--counts-revision')
    p.add_argument('--docs', type=Path)
    p.add_argument('--sdw', type=Path)
    p.add_argument('--sdw-blob')
    p.add_argument('--out',type=Path,required=True)
    p.add_argument('archives',type=Path,nargs='*')
    args=p.parse_args()
    routes=roster()
    state=parse(args.previous.read_bytes()) if args.previous else blank(routes)
    require(state['format']==FORMAT and state['routes']==ROUTES and set(state['members'])==set(routes),'state identity')
    if args.previous:
        require(state['summary']==summary(state),'prior state totals')
    elif args.sdw is None:
        raise ValueError('initialization requires SDW archive')
    state['checked']=datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00','Z')
    state['issues']=[]
    batches=sorted((load_day(path,routes) for path in args.archives),key=lambda d:d['day'])
    restore_coverage(state,routes,batches)
    previous_metrics = state.get('research',{}).get('observations_v2')
    if previous_metrics is not None:
        require(calculate(state,routes)==previous_metrics,'previous research mismatch')
    new_dates=[b['day'] for b in batches if update(state,b)]
    require(state['history'], 'need at least one signed daily file')
    sdw_update(state,routes,args.sdw,args.sdw_blob)
    doc_update(state,args.docs)
    state['summary']=summary(state)
    metrics=attach(state,routes)
    state['new_dates']=new_dates
    secondary=supplement(state,routes,args.counts,args.counts_revision,normalized)
    state['issues']=[k for k,s in state['members'].items() if s['status'] in
        ('check_required','identity_changed','missing','older','incomplete') or
        s.get('doc_status') in ('unavailable','format_review')]
    if (datetime.now(timezone.utc)-utc(state['history'][-1]['at']))>timedelta(hours=36):
        state['issues'].append('late_publication')
    for day in state['history']:
        if day['day'] in new_dates:
            state['issues'].extend(day['review'])
            if day['gap_days']:
                state['issues'].append('date_gap')
    for row in metrics['published']:
        if row['day'] in new_dates:
            state['issues'].extend(row['gaps'])
            if row['counter_review']:
                state['issues'].append('counter_review')
                state['issues'].extend(row['counter_review'])
            if row['delayed']:
                state['issues'].append('delayed_reading')
    state['issues']=sorted(set(state['issues']))
    state.setdefault('checks',[]).append(dict(at=state['checked'],days=new_dates,
        sdw_blob=args.sdw_blob,counts_revision=args.counts_revision,docs={k:s['doc_status'] for k,s in state['members'].items() if 'doc_status' in s},
        issues=state['issues']))
    with args.out.open('xb') as f:
        f.write(packed(state)+b'\n')
    print(json.dumps({**state['summary'],'ingested':new_dates,'review':state['issues'],'secondary':secondary,
                      'new_publications':[d for d in metrics['published'] if d['day'] in new_dates],
                      'fully_inside':metrics['full']['fully_inside']['all']},indent=2))


if __name__=='__main__':
    main()
