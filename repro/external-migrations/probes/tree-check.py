import os,sys,asyncio
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path('tree/src').resolve()))
import httpx
from routers.mcp_http import _call_tool,_TOOLS
from urllib.parse import urlparse
async def get(self,url,**kwargs):
 key=urlparse(url).path.strip('/')
 return httpx.Response(200,json={'data':[{'id':'synthetic-'+key}]},request=httpx.Request('GET',url))
async def check():
 with patch.object(httpx.AsyncClient,'get',get):
  direct=await _call_tool('market_stores',{'country':'PE'},'fixture')
  combined=await _call_tool('market_discover',{'country':'PE'},'fixture')
  print('stores',direct,combined['stores']);assert direct==combined['stores'] and direct!=combined
  print('countries',combined['countries'],'registered HTTP',any(t['name']=='market_countries' for t in _TOOLS))
asyncio.run(check())
