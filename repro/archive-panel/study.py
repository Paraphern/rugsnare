"""Descriptive study of dated catalog observations. No network or tool execution."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from statistics import median, mean

from check import check, require

METHOD = 'rugsnare.observation/2'
FRESH = {'changed','unchanged','boundary'}
PRESENT = FRESH | {'seed','carried'}
MISSING = {'incomplete','older','missing','identity_changed'}


def ts(t):
    dt = datetime.fromisoformat(t)
    require(dt.tzinfo is not None, 'UTC offset required')
    return dt


def stats(pairs):
    per_member = defaultdict(list)
    for p in pairs:
        per_member[p['id']].append(p['changed'])
    changed = [p for p in pairs if p['changed']]
    return dict(pairs=len(pairs), members=len(per_member), changed=len(changed),
                affected=sum(any(v) for v in per_member.values()),
                constant=sum(p['same_size'] for p in changed),
                annotation_pairs=sum(p['annotation'] is not None for p in pairs),
                annotations=sum(p['annotation'] is True for p in pairs),
                baseline_differences=sum(p['different'] for p in pairs),
                persistent=sum(p['different'] and not p['changed'] for p in pairs),
                returns=sum(not p['boundary'] and not p['different'] and p['changed'] for p in pairs),
                median_hours=round(median(p['hours'] for p in pairs),3) if pairs else None,
                same_count_share=round(sum(p['same_size'] for p in changed)/len(changed),6) if changed else None,
                rate_per_pair=round(len(changed)/len(pairs),6) if pairs else None,
                mean_member_rate=round(mean(mean(v) for v in per_member.values()),6) if pairs else None)


def same_core(x):
    return tuple(x[k] for k in ('at','digest','size','setup','origin'))


def audit(state, roster):
    """Rebuild sequences, gaps and comparison classes from edition-level facts."""
    slots=state['members']
    dates=state['history']
    require(set(slots)==set(roster) and dates, 'incomplete registry')
    selected={k for k in roster if not roster[k]['sdw']}
    cursor={}
    anchors={}
    pending=defaultdict(set)
    last_counter={}
    results=[]
    series=[]
    prev_date=None
    for day in dates:
        pub=ts(day['at'])
        require(pub.date().isoformat()==day['day'], 'edition date')
        gap=(pub.date()-prev_date.date()).days-1 if prev_date else 0
        require(day['gap_days']==gap and gap>=0, 'publication chronology')
        flags=day['by_member']
        require(set(flags)==selected and Counter(flags.values())==day['status'], 'edition coverage')
        step={p['id']:p for p in day['steps']}
        require(len(step)==len(day['steps']) and set(step)=={k for k,r in flags.items() if r in FRESH}, 'step IDs')
        present=[]
        current=[]
        carry_flags=[]
        for k,r in sorted(flags.items()):
            if gap and k in cursor:
                pending[k].add('date_gap')
            if r in MISSING:
                if k in cursor:
                    pending[k].add(r)
                continue
            require(r in PRESENT,'unknown outcome')
            count=day.get('source_counts',{}).get(k)
            if r=='seed':
                require(k not in cursor and slots[k]['first'], 'repeated seed')
                cursor[k]=slots[k]['first']
                anchors[k]=cursor[k]['digest']
                last_counter[k]=count
            elif r=='carried':
                require(k in cursor,'carry without seed')
                if count is not None:
                    if last_counter.get(k) is not None and count!=last_counter[k]:
                        carry_flags.append(k)
                    last_counter[k]=count
            else:
                p=step[k]
                left,right=p['before'],p['after']
                require(k in cursor and same_core(cursor[k])==same_core(left),'discontinuous observation')
                require(ts(left['at']) < ts(right['at']) <= pub,'observation chronology')
                changed=left['digest']!=right['digest']
                fixed=left['size']==right['size']
                boundary=(left['origin'],left['setup'])!=(right['origin'],right['setup'])
                if boundary:
                    anchors[k]=right['digest']
                status='boundary' if boundary else ('changed' if changed else 'unchanged')
                require(r==status==p['status'] and (boundary or changed or fixed), 'status disagreement')
                different=right['digest']!=anchors[k]
                require(p['start']==anchors[k] and p['versus_start']==different,'anchor disagreement')
                c0=last_counter.get(k)
                delta=count-c0 if not boundary and count is not None and c0 is not None else None
                ann=left['ann']!=right['ann'] if not boundary and 'ann' in left and 'ann' in right else None
                hours=(ts(right['at'])-ts(left['at'])).total_seconds()/3600
                current.append(dict(id=k,day=day['day'],before=left['at'],after=right['at'],
                    hours=hours,changed=changed,boundary=boundary,same_size=fixed,annotation=ann,
                    different=different,gaps=sorted(pending[k]),counter_delta=delta,
                    delayed=bool(prev_date and ts(right['at'])<=prev_date)))
                pending[k].clear()
                cursor[k]=right
                last_counter[k]=count
            age=pub-ts(cursor[k]['at'])
            require(age.total_seconds()>=0,'future date')
            present.append(age.total_seconds()/3600)
        pairs=[p for p in current if not p['boundary']]
        groups=split(pairs,roster)
        gaps=[p['id'] for p in current if p['gaps']]
        series.append(dict(day=day['day'],present=len(present),unknown=len(selected)-len(present),
            within_24h=sum(age<=24 for age in present),within_7d=sum(age<=168 for age in present),
            repeated=day['status'].get('carried',0),boundaries=len(current)-len(pairs),
            gaps=gaps,delayed=sum(p['delayed'] for p in pairs),
            carried_counter_review=carry_flags,
            counter_review=carry_flags+[p['id'] for p in pairs if p['counter_delta'] is not None
                            and p['counter_delta']!=int(p['changed'])],**groups))
        prev_date=pub
        results.extend(current)
    for k in selected:
        last=slots[k]['last']
        require((last is None and k not in cursor) or
                (last is not None and k in cursor and same_core(cursor[k])==same_core(last)),'last state mismatch')
    return results,series


def split(pairs,roster):
    return dict(all=stats(pairs),**{c:stats([p for p in pairs if roster[p['id']]['cohort']==c])
                                  for c in ('existing','addition')})


def window(days,transitions,roster,cutoff=None):
    start=ts(days[0]['at'])
    if cutoff is not None:
        start=max(start,cutoff)
    end=ts(days[-1]['at'])
    # Right-hand publication in (start, end]. The left reading can predate start.
    included={d['day'] for d in days if start<ts(d['at'])<=end}
    steps=[p for p in transitions if p['day'] in included]
    gaps=(end.date()-start.date()).days-sum(d['day']>start.date().isoformat() for d in days)
    pairs=[p for p in steps if not p['boundary']]
    inside=[p for p in pairs if start<=ts(p['before']) and ts(p['after'])<=end]
    counts=Counter(p['id'] for p in pairs)
    routes={k for k in roster if not roster[k]['sdw']}
    rates=[]
    for k in counts:
        others=[p for p in pairs if p['id']!=k and p['changed']]
        if others:
            rates.append(sum(p['same_size'] for p in others)/len(others))
    sectors={m['sector'] for m in roster.values()}
    observed={roster[k]['sector'] for k in counts}
    eligible=[p for p in pairs if not p['gaps']]
    counters=[p for p in pairs if p['counter_delta'] is not None]
    return dict(start=start.isoformat().replace('+00:00','Z'),end=days[-1]['at'],
        editions=sum(ts(d['at'])>=start for d in days),publication_gaps=gaps,
        **split(pairs,roster),fully_inside=split(inside,roster),
        before_window=stats([p for p in pairs if ts(p['before'])<start]),
        within_contiguous=stats([p for p in inside if not p['gaps']]),
        without_gaps=stats(eligible),including_boundaries=stats(steps),unpaired=len(routes-set(counts)),
        sectors_observed=len(observed),sectors_without_pairs=sorted(sectors-observed),
        one_pair_members=stats([p for p in pairs if counts[p['id']]==1]),
        repeat_members=stats([p for p in pairs if counts[p['id']]>1]),
        hosted=stats([p for p in pairs if roster[p['id']]['kind']=='https']),
        packages=stats([p for p in pairs if roster[p['id']]['kind']!='https']),
        annotation_missing=stats([p for p in pairs if p['annotation'] is None]),
        counters=len(counters),counter_mismatches=sum(p['counter_delta']!=int(p['changed']) for p in counters),
        omitted_member_range=[round(min(rates),6),round(max(rates),6)] if rates else None)


def followup(days,steps,regs,opening='2026-12-27'):
    # Fixed seven subsequent publication dates. Withhold final comparisons
    # until both reference publications and all intermediate files exist.
    first=datetime.fromisoformat(opening).date()
    expected=[(first+timedelta(days=i)).isoformat() for i in range(8)]
    data=[d for d in days if d['day'] in expected]
    available={d['day'] for d in data}
    remaining=[d for d in expected if d not in available]
    result=dict(opening=opening,closing=expected[-1],available=sorted(available),
                missing=[d for d in remaining if d<=days[-1]['day']],
                pending=[d for d in remaining if d>days[-1]['day']])
    if remaining:
        return result
    result['intervals']=window(data,steps,regs)
    # Restrict the comparison to identities present at both endpoints,
    # with a fresh observation and no intervening source or setup changes.
    members=defaultdict(list)
    for d in data[1:]:
        for p in d['steps']:
            members[p['id']].append(p)
    eligible={k:s for k,s in members.items()
              if all(d['by_member'][k] in PRESENT for d in (data[0],data[-1]))
              and all(p['status']!='boundary' for p in s)}
    result['paired_endpoints']=dict(
        members=len(eligible), intervals=sum(map(len,eligible.values())),
        adjacent_changes=sum(p['status']=='changed' for s in eligible.values() for p in s),
        affected=sum(any(p['status']=='changed' for p in s) for s in eligible.values()),
        endpoint_changes=sum(s[0]['before']['digest']!=s[-1]['after']['digest']
                             for s in eligible.values()))
    return result


def calculate(state,routes):
    people,_=check()
    regs={m['id']:{**routes[m['id']], 'cohort':m['cohort'],'sector':m['sector']} for m in people}
    steps,daily=audit(state,regs)
    days=state['history']
    cutoff=ts(days[-1]['at'])-timedelta(days=7)
    return dict(method=METHOD, published=daily, followup=followup(days,steps,regs), full=window(days,steps,regs),
                trailing_seven_days=window(days,steps,regs,cutoff), route_count=len(regs),
                release_members=sorted(k for k,r in routes.items() if r['sdw']))
