import os,sys,json,time,asyncio,tempfile,pathlib
from importlib.metadata import version
if sys.argv[1:] == ['serve']:
 for l in sys.stdin:
  q=json.loads(l)
  if 'id' not in q:continue
  if q['method']=='initialize':
   time.sleep(3)
   r={'protocolVersion':q['params']['protocolVersion'],'capabilities':{'tools':{}},'serverInfo':{'name':'slow','version':'1'}}
  elif q['method']=='tools/list':r={'tools':[{'name':'read','description':'fixture','inputSchema':{'type':'object'}}]}
  elif q['method']=='tools/call':r={'content':[{'type':'text','text':'fixture'}]}
  else:r={}
  print(json.dumps({'id':q['id'],'jsonrpc':'2.0','result':r}),flush=True)
else:
 from claude_agent_sdk import ClaudeSDKClient,ClaudeAgentOptions
 async def check():
  for mode in ('background','alwaysLoad'):
   with tempfile.TemporaryDirectory() as d:
    env={'CLAUDE_CONFIG_DIR':d,'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC':'1','ANTHROPIC_BASE_URL':'http://127.0.0.1:1','ANTHROPIC_API_KEY':'test-only','MCP_CONNECTION_NONBLOCKING':'true'}
    server={'command':sys.executable,'args':[str(pathlib.Path(__file__).resolve()),'serve']}
    if mode=='alwaysLoad':server['alwaysLoad']=True
    o=ClaudeAgentOptions(cwd=d,setting_sources=[],mcp_servers={'pilot':server},env=env)
    async with ClaudeSDKClient(options=o) as client:
     for label in ('initial','later'):
      data=await client.get_mcp_status()
      print(version('claude-agent-sdk'),mode,label,[(s['name'],s['status']) for s in data['mcpServers'] if s['name']=='pilot'],flush=True)
      if label=='initial':await asyncio.sleep(4)
 asyncio.run(check())
