import json,sys
for line in sys.stdin:
    q=json.loads(line)
    if 'id' not in q: continue
    result={'initialize':{'protocolVersion':'2025-06-18','capabilities':{'tools':{}},'serverInfo':{'name':'demo','version':'1.0.0'}},'tools/list':{'tools':json.load(open('tools.json'))},'resources/list':{'resources':[]},'prompts/list':{'prompts':[]}}[q['method']]
    print(json.dumps(dict(jsonrpc='2.0',id=q['id'],result=result)),flush=True)
