import os,json,subprocess,threading,select
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
ID='11111111-2222-4333-8444-555555555555'
class Stub(BaseHTTPRequestHandler):
 def do_POST(self):
  self.rfile.read(int(self.headers.get('Content-Length',0)))
  good=self.path==f'/v1/data_sources/{ID}/query';print('HTTP',self.command,self.path,good,flush=True)
  self.send_response(200 if good else 400);self.send_header('Content-type','application/json');self.end_headers();self.wfile.write(json.dumps({'results':[{'id':'pilot-row'}]} if good else {'code':'invalid_request_url'}).encode())
 def log_message(self,*a):pass
s=ThreadingHTTPServer(('127.0.0.1',0),Stub);threading.Thread(target=s.serve_forever,daemon=True).start()
for v in ['2.1.0','2.2.1']:
 with subprocess.Popen(['node','bin/cli.mjs'],cwd=f'notion-{v}/package',stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=open(f'notion/{v}.stderr','w'),text=True,env={'PATH':os.environ['PATH'],'BASE_URL':f'http://127.0.0.1:{s.server_port}','OPENAPI_MCP_HEADERS':'{"Authorization":"Bearer fixture","Notion-Version":"2025-09-03"}'}) as p:
  def ask(i,m,a):
   p.stdin.write(json.dumps(dict(id=i,jsonrpc='2.0',method=m,params=a))+'\n');p.stdin.flush()
   if not select.select([p.stdout],[],[],8)[0]:raise TimeoutError(m)
   return json.loads(p.stdout.readline())
  try:
   ask(1,'initialize',dict(protocolVersion='2025-06-18',capabilities={},clientInfo={'name':'pilot','version':'1'}));p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');p.stdin.flush()
   tools=ask(2,'tools/list',{})['result']['tools'];tool=next(t for t in tools if t['name']=='API-query-data-source');print(v,tool['inputSchema'].get('required'),list(tool['inputSchema']['properties'])[:10],flush=True);Path(f'notion/{v}.json').write_text(json.dumps(tool))
   print(ask(3,'tools/call',dict(name=tool['name'],arguments={'data_source_id':ID})),flush=True)
  finally:p.terminate()
