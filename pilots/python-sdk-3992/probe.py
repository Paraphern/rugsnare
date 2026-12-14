"""Offline regression probe for modelcontextprotocol/python-sdk#3992."""
import asyncio, json
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import create_model

Person = create_model("Person", name=(str, ...), title=(str, "friend"))

def nested(who: Person) -> str:
    return who.name + ":" + who.title

def flat(name: str, title: str = "friend") -> str:
    return name + ":" + title

async def main():
    schemas = {}
    for case, fn in [("flat", flat), ("nested", nested), ("override", nested)]:
        server = MCPServer("fixture")
        server.add_tool(fn, name="greet")
        if case == "override":
            # Fault injection only. Keep the original argument validator.
            server._tool_manager.get_tool("greet").parameters = schemas["flat"]
        schemas[case] = (await server.list_tools())[0].input_schema
        results = []
        for args in [{"name":"Ada"}, {"who":{"name":"Ada"}}, {}]:
            try:
                result = await server.call_tool("greet", args)
                assert result.content[0].text == "Ada:friend"
                results.append(True)
            except ToolError as exc:
                assert "Field required" in str(exc) and ("name" if case == "flat" else "who") in str(exc)
                results.append(False)
        assert results == [case == "flat", case != "flat", False], results
    print(json.dumps(schemas))

asyncio.run(main())
