"""Execute only in a fresh disposable pilot directory."""
from pathlib import Path
import json
import subprocess
from join import read, join

if Path('.rugsnare').exists():
    raise SystemExit('Use a clean working directory')
base = dict(name='balance',description='Balance in rubles',
            inputSchema=dict(type='object',properties={'id':{'type':'string'},'limit':{'type':'number'}}))
cases = {
    'same': [base],
    'key order': [dict(base,inputSchema=dict(type='object',properties={'limit':{'type':'number'},'id':{'type':'string'}}))],
    'registry description only': [base],
    'registry package version only': [base],
    'unit wording': [dict(base,description='Balance in kopecks')],
    'new tool': [base,dict(base,name='summary')],
    'removed tool': [],
    'rename': [dict(base,name='get_balance')],
    'required id': [dict(base,inputSchema=dict(base['inputSchema'],required=['id']))],
    'new optional field': [dict(base,inputSchema=dict(type='object',properties={**base['inputSchema']['properties'],'extra':{'type':'string'}}))],
    'id type': [dict(base,inputSchema=dict(type='object',properties={'id':{'type':'integer'},'limit':{'type':'number'}}))],
    'output schema': [dict(base,outputSchema={'type':'object','properties':{'amount':{'type':'number'}}})],
    'read only hint': [dict(base,annotations={'readOnlyHint':True})],
    'both descriptions': [dict(base,description='Balance in cents')],
    'same metadata (behavior unknown)': [base],
}
def save(file, value):
    Path(file).write_text(json.dumps(value))

def rug(cmd):
    p = subprocess.run(['rugsnare',cmd,'--config','mcp.json','--json'],capture_output=True,timeout=25)
    if p.returncode not in ([0] if cmd=='scan' else [0,1]):
        raise RuntimeError(p.stderr)
    return json.loads(p.stdout)

def scan(source, target, *extra):
    subprocess.run(['skillspector','scan',source,'--mcp-registry','--format','json','--output',target,*extra],
                   check=True,timeout=60,stdout=subprocess.DEVNULL)

save('tools.json',[base])
assertion = rug('scan')
if assertion['failed'] or assertion['scanned'] != 1:
    raise RuntimeError('baseline failed')
scan('reg.json','previous.json')
results = {}
for i,(label,tools) in enumerate(cases.items(),1):
    registry = read('reg.json')
    server = registry['servers'][0]['server']
    if i in (3,14):
        server['description']='Updated listing'
    if i==4:
        server['packages'][0]['version']='1.0.1'
    save('current.json',registry)
    save('tools.json',tools)
    scan('current.json','report.json','--mcp-registry-compare','previous.json')
    save('diff.json',rug('diff'))
    result = join(read('report.json'),read('diff.json'),server['name'],server['version'],'demo')
    print(i,label,result['registry'],result['observed_tool_counts'],flush=True)
    results[label]=result
    if i==5:
        for file in ('report.json','diff.json'):
            Path('example-'+file).write_bytes(Path(file).read_bytes())
save('results.json',results)
