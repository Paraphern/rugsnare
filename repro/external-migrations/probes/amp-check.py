import asyncio,sys,types
from pathlib import Path
from unittest.mock import AsyncMock
pkg=types.ModuleType('amplifier_module_tool_mcp');pkg.__path__=[str(Path('amp/src/amplifier_module_tool_mcp').resolve())];sys.modules[pkg.__name__]=pkg
from amplifier_module_tool_mcp.discovery import discover_tools,discover_resources
from mcp.types import ListToolsResult,ListResourcesResult
async def check():
 s=AsyncMock()
 s.list_tools.return_value=ListToolsResult.model_validate({'tools':[{'name':'read','description':'fixture','inputSchema':{'type':'object'}}]})
 s.list_resources.return_value=ListResourcesResult.model_validate({'resources':[{'uri':'file:///demo','name':'demo','mimeType':'text/plain'}]})
 tools=await discover_tools(s);resources=await discover_resources(s,server_name='fixture')
 assert tools[0]['input_schema']=={'type':'object'} and resources[0]['mime_type']=='text/plain'
 print(tools,resources)
asyncio.run(check())
