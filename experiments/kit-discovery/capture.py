import asyncio, json
from fastmcp import FastMCP, Client
from pydantic import BaseModel
from discovery import build_search_transform

class Item(BaseModel):
    count: int
    note: str | None = None

class Report(BaseModel):
    backup: Item | None = None
    item: Item

async def capture(dynamic):
    app = FastMCP("fixture")
    @app.tool
    def report(item: Item) -> Report:
        return Report(item=item, backup=item)
    if dynamic:
        app.add_transform(build_search_transform(1, []))
    async with Client(app) as client:
        args = {"item": {"count": 7, "note": "ok"}}
        if dynamic:
            found = await client.call_tool("search_tools", {"query": "report"})
            tool = json.loads(found.content[0].text)[0]
            result = await client.call_tool("call_tool", {"name":"report","arguments":args})
        else:
            tool = (await client.list_tools())[0].model_dump(mode="json",by_alias=True,exclude_none=True)
            result = await client.call_tool("report", args)
        return {"tool":tool,"result":{"content":[c.model_dump(mode="json") for c in result.content],"structuredContent":result.structured_content,"isError":result.is_error}}

async def main():
    print(json.dumps([await capture(False), await capture(True)]))

asyncio.run(main())
