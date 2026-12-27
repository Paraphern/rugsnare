"""Confirm frozen endpoint ownership in both archive snapshots and record change counts."""
import json
from pathlib import Path
from archive.extract import publish,links,check
roster={m['id']:m for i in range(6) for m in json.loads(Path(f'observatory/scale/members-{i}.json').read_bytes())}
ids=links()
rows={}
for day in ('20','21'):
    seen=set()
    with publish(day,'servers',None) as f:
        for line in f:
            entry=json.loads(line)
            sid=entry['id']
            if sid not in ids:continue
            i=ids[sid]
            check(i not in seen)
            seen.add(i)
            m=roster[i]
            rows.setdefault(i,{})[day]=dict(endpoint=entry['endpoint']==m['kind']+':'+m['name'],stdio=entry['transport']=='stdio',listed=not entry['delisted'])
    print('Edition',day,'identities',len(seen))
for file in ('changes','extras_changes'):
    with publish('21',file,None) as f:
        count=0
        for line in f:
            val=json.loads(line)
            if val['serverId'] in ids:
                count+=1
                rows[ids[val['serverId']]].setdefault(file,[]).append(val['observedAt'])
        print('Edition 21',file,count)
Path('metadata.json').write_text(json.dumps(rows,sort_keys=True,separators=(',',':'))+'\n')
