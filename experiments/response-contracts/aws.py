"""Offline regression fixture for aws/context-ontology-accelerator issue 421.
Python 3.12 with pydantic 2.13.4, jsonschema 4.x and the branch CLI on PATH.
Run python replay.py from this directory. No AWS credentials or network needed.
Synthetic output only. Model mirrors the success branch in packages/mcp-server/src/coa_mcp/contracts.py.
The reporter observed the string. The conversion below models a possible producer fix.
"""
import json
import subprocess
import tempfile
from decimal import Decimal
from pathlib import Path
from typing import Literal
from pydantic import BaseModel, ConfigDict
from jsonschema import Draft202012Validator

class NamespaceSummaryModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    namespaceId: str
    name: str
    displayName: str | None = None
    status: Literal["ACTIVE", "ARCHIVED", "DELETING", "DELETED", "DELETE_FAILED"]
    language: str
    sourceCount: int | None = None
    createdAt: str | None = None
    updatedAt: str | None = None

class Success(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: Literal["OK", "EMPTY"]
    namespaces: list[NamespaceSummaryModel]
    nextToken: str | None = None

def payload(*counts):
    rows = []
    for i, count in enumerate(counts):
        row = dict(namespaceId=str(i), name="fixture", status="ACTIVE", language="en")
        if count is not ...:
            row["sourceCount"] = count
        rows.append(row)
    return json.loads(json.dumps(dict(state="OK" if rows else "EMPTY", namespaces=rows), default=str))

d = Decimal("4")
cases = dict(empty=payload(), missing=payload(...), null=payload(None), zero=payload(0),
             before=payload(d), after=payload(int(d)), mixed=payload(0,d), fractional=payload(4.5))
expected = [True,True,True,True,False,True,False,False]
schema = Success.model_json_schema()
validator = Draft202012Validator(schema)
assert [validator.is_valid(x) for x in cases.values()] == expected
assert Success.model_validate(cases["before"]).namespaces[0].sourceCount == 4
assert list(next(validator.iter_errors(cases["mixed"])).path) == ["namespaces",1,"sourceCount"]

# Isolate only the sourceCount constraint. RugSnare 1.7.2 does not evaluate $defs/anyOf.
projection = {"type":"object","properties":{"namespaces":{"type":"array","items":{
    "type":"object","properties":{"sourceCount":{"type":["integer","null"]}}}}}}
name = "list_namespaces"
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    examples = [dict(id=k, tool=name, response=v) for k,v in cases.items()]
    (root/"cases.json").write_text(json.dumps(examples))
    for label, contract in [("model",schema),("count",projection)]:
        tools = [dict(name=name, inputSchema={"type":"object"},outputSchema=contract)]
        (root/"tools.json").write_text(json.dumps(dict(tools=tools)))
        # Identical snapshots isolate acceptance. This does not measure version drift.
        p = subprocess.run(["rugsnare","impact","tools.json","tools.json","cases.json"],
                           cwd=root, capture_output=True, text=True)
        results = json.loads(p.stdout)["examples"]
        actual = {r["id"]:r["current"] for r in results}
        print(label,actual)
        if label in ("model","count"):
            assert actual == {k:"accepted" if ok else "rejected" for k,ok in zip(cases,expected)}

