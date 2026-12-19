"""Diagnostic-only synthetic partial schema. No Bridle code or server calls."""
import json,copy,os,subprocess,tempfile
import sys
from pathlib import Path
if not __debug__:
    sys.exit('Run without -O so the assertions execute')
cli = Path(__file__).resolve().parents[2] / "product" / "src" / "cli.js"
def run(args):
    p=subprocess.run(["node",str(cli),"impact",*args],capture_output=True,env={'PATH':os.environ['PATH']},text=True,timeout=10)
    if p.stderr: print(p.stderr)
    return p.returncode,json.loads(p.stdout)
def save(p,obj):
    Path(p).write_text(json.dumps(obj,indent=2)+'\n')
def make(name,props,required=()):
    return {'name':name,'inputSchema':dict(type='object',properties=props,required=list(required))}
s={'type':'string'}
positive={'type':'integer','exclusiveMinimum':0}
rd=[make('get_policy',{'fresh':{'type':'boolean','default':False}}),make('get_spend_summary',{}),make('list_transactions',{'limit':{'type':'integer','minimum':1,'maximum':200,'default':20},'status':{'anyOf':[{'type':'string','enum':['approved','rejected']},{'type':'null'}]}})]
full=rd+[make('pay',{'destination':s,'amount':positive,'token':s},['destination','amount']),make('fetch_paid_url',{'url':s,'max_amount':positive},['url','max_amount'])]
def example(iden,name,data): return dict(id=iden,tool=name,arguments=data)
ex=[example('policy','get_policy',{}), example('summary','get_spend_summary',{}),example('min','list_transactions',{'limit':1}),example('max','list_transactions',{'limit':200}),example('pay','pay',{'destination':'synthetic','amount':1}),example('fetch','fetch_paid_url',{'url':'https://example.invalid','max_amount':1})]
with tempfile.TemporaryDirectory() as output:
    os.chdir(output)
    save('examples.json',ex)
    save('example-union.json',[example('status','list_transactions',{'status':'approved'})])
    save('readonly.json',dict(tools=rd))
    save('base.json',dict(tools=full))
    save('reordered.json',dict(tools=list(reversed(full))))
    lower=copy.deepcopy(full)
    lower[2]['inputSchema']['properties']['limit']['maximum']=199
    save('tightened.json',dict(tools=lower))
    optional=copy.deepcopy(full)
    optional[2]['inputSchema']['properties']['other']={'type':'boolean'}
    save('optional.json',dict(tools=optional))
    for n,exname,rc in [('base','examples',0),('reordered','examples',0),('optional','examples',0),('tightened','examples',1),('readonly','examples',1),('base','example-union',2)]:
        status,payload=run(['base.json',n+'.json',exname+'.json'])
        print(n,exname,status,[(x['id'],x['status']) for x in payload['examples']])
        save('result-'+n+'-'+exname+'.json',payload)
        assert status==rc

    rc,generated=run(['generate','base.json'])
    assert rc==0 and len(generated)==15
    save('generated.json',generated)
    for n,count in [('base',0),('reordered',0),('optional',0),('tightened',1)]:
        status,payload=run(['base.json',n+'.json','generated.json'])
        failed=[x['id'] for x in payload['examples'] if x['status']=='breaking']
        print(n, 'generated',len(failed),'/',len(payload['examples']), failed)
        assert len(failed)==count and status==int(count>0)
        if n=='tightened':
            assert [x['arguments'] for x in generated if x['id'] in failed]==[{'limit':200}]
        save('result-'+n+'-generated.json',payload)
