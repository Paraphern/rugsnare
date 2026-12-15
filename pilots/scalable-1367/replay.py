"""Offline checks for HKUDS/Vibe-Trading #1367 and cgycorey/Vibe-Trading PR 2.

Run from a fresh directory with Python 3.12 and rugsnare@1.7.2 on PATH:
  python replay.py before.py after.py

Supply the reviewed agent/src/trading/connectors/scalable/mcp.py files from
HKUDS/Vibe-Trading@97cd5e0 and cgycorey/Vibe-Trading@0abbdca134ac2e0be544ab31f7f8662d3ccd9e1c.
Only use trusted files. Both modules execute locally. No broker connection.
Minimal request schemas based on #1367 comment 7680039816 and the old assumption.
The current field is candidate validation, not a backwards compatibility verdict.
"""
import json, subprocess, sys, runpy, tempfile
from pathlib import Path
from types import SimpleNamespace
upstream, fixed = [SimpleNamespace(**runpy.run_path(f)) for f in sys.argv[1:]]
tmp = tempfile.TemporaryDirectory()
root = Path(tmp.name)
Path(root/'old.json').write_text('{"tools": [{"name": "get_security_quote", "inputSchema": {"type": "object", "properties": {"symbols": {"type": "array", "items": {"type": "string"}}}, "required": ["symbols"]}}]}')
Path(root/'new.json').write_text('{"tools": [{"name": "get_security_quote", "inputSchema": {"type": "object", "properties": {"isin": {"type": "string"}, "portfolioId": {"type": "string"}}, "required": ["isin"]}}]}')
cli='rugsnare'
def run(*a):
 p=subprocess.run([cli,*a],cwd=root,capture_output=True,text=True)
 assert p.returncode in (0,1,2),p.stderr
 return json.loads(p.stdout)
s='IE00B4L5Y983'
keys=['account','account_number','portfolio_id','portfolioId']
for mod in (upstream,fixed):
 rows=[]
 for k in [None]+keys:
  args=mod.remote_arguments('quote',{'symbol':s,**({k:'P-1'} if k else {})})
  if mod==fixed: assert args=={'isin':s,**({'portfolioId':'P-1'} if k else {})}
  rows.append(dict(id=k or 'single',tool='get_security_quote',arguments=args))
 Path(root/'cases.json').write_text(json.dumps(rows))
 report=run('impact','old.json' ,'new.json','cases.json')
 assert [x['current'] for x in report['examples']]==['accepted' if mod==fixed else 'rejected']*5
 print('before' if mod==upstream else 'after',[x['current'] for x in report['examples']])
for x in [{'symbol':'ABC'},{'symbols':[s,s]},{'isin':s,'symbol':'IE00B5BMR087'}]:
 try: fixed.remote_arguments('quote',x)
 except ValueError: continue
 raise AssertionError(x)
for op in ['account','positions']:
 for k in keys: assert fixed.remote_arguments(op,{k:'P-1'})=={'portfolioId':'P-1'}
print("8 portfolio checks and 3 invalid quote controls passed")
