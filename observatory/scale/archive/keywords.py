"""Verify the frozen edge keys, or summarize the keyword-level replay."""
import csv, json, sys
from pathlib import Path
from collections import Counter

def check(ok):
    if not ok: raise ValueError('inconsistent schema replay')

def edges(directory):
    with (directory/'comparison.csv').open() as f:
        return [r for r in csv.DictReader(f) if r['withinStratum']==r['changed']=='1']

def prepare(rows, folder):
    check(len(rows)==1129 and all(r['leftEdition']==r['rightEdition']=='20' for r in rows))
    folder.mkdir(exist_ok=True,parents=True)
    for i in range(3):
        data=[[r['id'],int(r['leftObs']),int(r['rightObs']),r['leftDigest'],r['rightDigest']]
              for r in rows[400*i:400*i+400]]
        (folder/f'edges-{i}.json').write_text(json.dumps(data,separators=(',',':'))+'\n')

def classify(r):
    if r['added'] or r['removed']:return 'name_set'
    if r['nonDoc']:return 'other_schema'
    if r['description']:return 'tool_description_with_or_without_schema_text'
    fields=set(r['input']['keywords']+r['output']['keywords'])
    check(fields and all(x[1:] in ['description','title','examples','$comment'] for x in fields))
    return 'removed_titles_only' if fields=={'-title'} else 'other_schema_text_only'

def summarize(rows, sources, directory):
    check(len(rows)==len(sources)==1129)
    results=[]
    for row,r in zip(rows,sources,strict=True):
        check([row['id'],int(row['leftObs']),int(row['rightObs'])]==[r['id'],r['left'],r['right']])
        check(all(int(row[k])==r[k] for k in ('added','removed','modified','description')))
        check(all(int(row[k+'Schema'])==r[k]['count'] for k in ['input','output']))
        results.append(dict(id=r['id'],leftObs=r['left'],rightObs=r['right'],after=row['after'],
            registry=row['registry'],primary=int(row['primary']),sameVersion=int(row['sameVersion']),
            shape=classify(r),modified=r['modified'],inputs=r['input']['count'],outputs=r['output']['count'],
            inputTextOnly=r['input']['doc'],outputTextOnly=r['output']['doc'],
            inputKeywords=' '.join(r['input']['keywords']),outputKeywords=' '.join(r['output']['keywords'])))
    def stats(rr):
        titles=[x for x in rr if x['shape']=='removed_titles_only']
        return dict(n=len(rr),categories=dict(Counter(r['shape'] for r in rr)),
                    titleImpact={k:sum(r[k] for r in titles) for k in ['modified','inputs','outputs']},
                    schemaChanges={k:sum(r[k] for r in rr) for k in ['inputs','outputs','inputTextOnly','outputTextOnly']})
    primary=[r for r in results if r['primary']]
    window=[r for r in results if r['registry']=='pypi' and r['sameVersion'] and '2026-12-18'<=r['after'][:10]<='2026-12-20']
    summary=dict(primary=stats(primary),primarySameVersion=stats([r for r in primary if r['sameVersion']]),
                 pypiWindow=stats([r for r in window if r['primary']]),pypiExtended=stats(window))
    (directory/'keywords.json').write_text(json.dumps(summary,indent=2,sort_keys=True)+'\n')
    with (directory/'keywords.csv').open('w',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=results[0].keys(),lineterminator='\n')
        writer.writeheader()
        for r in results:
            for k in ('inputKeywords','outputKeywords'):
                r[k]='['+r[k]+']'
            writer.writerow(r)

if __name__=='__main__':
    dest=Path(sys.argv[1])
    if sys.argv[2]=='--prepare': prepare(edges(dest),Path(sys.argv[3]))
    else: summarize(edges(dest),json.loads(Path(sys.argv[2]).read_bytes()),dest)
