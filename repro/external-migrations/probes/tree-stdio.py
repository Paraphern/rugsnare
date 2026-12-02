import json
from unittest.mock import patch
from importlib.metadata import version
from market_core import market_mcp as server
print('cli-market-core',version('cli-market-core'))
with patch.object(server,'api',side_effect=lambda method,path:{'data':[{'id':'synthetic'+path}]}):
 new=json.loads(server.handle_tool('market_discover',{},'default'))
 for key in ['countries','stores']:
  old=json.loads(server.handle_tool('market_'+key,{},'legacy'));print(key,old,new[key]);assert old['data']==new[key]['data']
