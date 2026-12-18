"""Recount the normalized records without running Node or the fixture."""
from collections import Counter
import json
from pathlib import Path
import sys

if not __debug__:
    raise RuntimeError('Assertions required. Run without -O.')

path = Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).with_name('results.jsonl')
rows = [json.loads(line) for line in path.read_text().splitlines()]
cases = ['stable', 'keys', 'description', 'extra-board']
slots = [(c,n) for c in cases for n in range(1,11)]
assert Counter((x['case'], x['trial']) for x in rows) == Counter(slots)
assert len({r['operationSha256'] for r in rows}) == len({r['toolHash'][0] for r in rows}) == 1

for r in rows:
    blocked = r['case']=='description'
    assert r['notification']=='notifications/tools/list_changed'
    assert r['listings']==['client','proxy','client']
    assert r['firstFlags']==['A'] and r['flagsReset'] and r['secondRequested']
    assert r['catalogByteMatch'] == (r['case'] in ['stable','extra-board'])
    assert (r['toolHash'][0] != r['toolHash'][1]) == blocked
    assert r['secondClientList']==(['rugsnare_alert'] if blocked else ['mark_ready'])
    assert r['secondOutcome']==('contract-changed' if blocked else 'Ready')
    assert r['receivedIds']==([3] if blocked else [3,5])
    assert r['secondDelivered']==len(r['receivedIds'])-1
    assert r['proxyEvents'].count('call-dispatched')==len(r['receivedIds'])
    assert r['proxyEvents'].count('quarantine-call-block')==int(blocked)
    assert r['secondFlags']==([] if blocked else ['A','B'] if r['case']=='extra-board' else ['A'])

print('case,trials,second_received,blocked,board_A,board_B')
for case in cases:
    group = [r for r in rows if r['case']==case]
    print(case, len(group), sum(r['secondDelivered'] for r in group),
          sum(r['secondOutcome']=='contract-changed' for r in group),
          sum('A' in r['secondFlags'] for r in group),
          sum('B' in r['secondFlags'] for r in group), sep=',')
