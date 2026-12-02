"""Offline Prometheus #5 pilot. See README for the pinned versions."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import types
from unittest.mock import patch

OLD, NEW = 'stories-get-by-id', 'get_story'
SCHEMA = {'type': 'object', 'properties': {'storyPublicId': {'type': 'integer'}},
          'required': ['storyPublicId']}
STORIES = {42: 'Ready', 43: 'Done'}
SELF = Path(__file__).resolve()


def tool(name):
    return {'name': name, 'description': 'Get a Shortcut story by public ID.', 'inputSchema': SCHEMA}


def response(method, params, name, wrong_state=False):
    if method == 'initialize':
        return {'protocolVersion': params['protocolVersion'], 'serverInfo': {'name': 'story-fixture', 'version': '1'}, 'capabilities': {'tools': {}}}
    if method == 'tools/list':
        return {'tools': [tool(name)]}
    if method == 'tools/call':
        if params['name'] != name:
            raise ValueError('tool unavailable')
        ident = params['arguments']['storyPublicId']
        story = {'id': f'sc-{ident}', 'state': 'Closed' if wrong_state else STORIES[ident], 'labels': [], 'owner_ids': [], 'description': 'fixture'}
        return {'content': [{'type': 'text', 'text': json.dumps(story)}]}
    if method == 'ping':
        return {}
    raise ValueError('unsupported method')


def serve(name, wrong_state=False):
    for line in sys.stdin:
        q = json.loads(line)
        if 'id' not in q:
            continue
        envelope = {'jsonrpc': '2.0', 'id': q['id']}
        try:
            envelope['result'] = response(q['method'], q.get('params', {}), name, wrong_state)
        except (KeyError, ValueError) as exc:
            envelope['error'] = {'code': -32602, 'message': str(exc)}
        print(json.dumps(envelope), flush=True)


def tracker_test(src, migrated, name, ident):
    # Execute the pinned tracker. Substitute only the Claude adapter with deterministic dispatch.
    source = (src / 'lib/tracker.py').read_text()
    if migrated:
        source = source.replace(OLD, NEW)
    module = types.ModuleType('fixture_tracker')
    module.__file__ = str(src / 'lib/tracker.py')
    exec(compile(source, module.__file__, 'exec'), module.__dict__)
    reviewer = json.loads((src / 'templates/settings/reviewer.json').read_text())
    grants = reviewer['permissions']['allow']
    if migrated:
        grants = [g.replace(OLD, NEW) for g in grants]

    def dispatch(prompt, schema, mcp, allowed, budget):
        match = re.search(r'Call ([\w-]+) once for story (\d+)', prompt)
        called, number = match.groups()
        assert allowed == ['mcp__shortcut__' + called] and allowed[0] in grants
        assert schema == module.STORY_SCHEMA
        q = {'id': 1, 'jsonrpc': '2.0', 'method': 'tools/call',
             'params': {'name': called, 'arguments': {'storyPublicId': int(number)}}}
        out = subprocess.check_output([sys.executable, SELF, 'serve', name], text=True, input=json.dumps(q)+'\n')
        result = json.loads(out)
        if 'error' in result:
            assert result['error']['message'] == 'tool unavailable'
            return None
        return json.loads(result['result']['content'][0]['text'])

    adapter = types.SimpleNamespace(claude_json=dispatch)
    with patch.dict(sys.modules, events=adapter):
        return module.Tracker(be=module.Mcp()).get(f'sc-{ident}')


def main():
    parser = argparse.ArgumentParser()
    for arg in ('source', 'rugsnare', 'contracts', 'diff', 'out'):
        parser.add_argument('--'+arg, type=Path, required=True)
    opt = parser.parse_args()
    src, rs, contracts, diff, out = [getattr(opt,k).resolve() for k in ('source','rugsnare','contracts','diff','out')]
    out.mkdir(exist_ok=True, parents=True)
    def run(label, args, expected=0):
        proc = subprocess.run(args, cwd=work, capture_output=True, text=True, timeout=60)
        (out / (label+'.txt')).write_text(proc.stdout+'\n'+proc.stderr)
        if proc.returncode != expected:
            raise RuntimeError(f'{label}: exit {proc.returncode} (expected {expected}); see {out}')
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        for tag, name in [('old', OLD), ('new', NEW)]:
            server = [sys.executable, str(SELF), 'serve', name]
            config = {'mcpServers': {'story': {'command': server[0], 'args': server[1:]}}}
            (work/'config.json').write_text(json.dumps(config))
            run(tag+'-rug', [rs, 'scan' if tag=='old' else 'diff','--config','config.json','--json'], 0 if tag=='old' else 1)
            run(tag+'-paulo', [diff, 'snapshot','--out',out/(tag+'.paulo.json'),'--',*server])
            run(tag+'-contracts', [contracts,'--format','json','-o',out/(tag+'.contracts.json'),'snapshot','--command',server[0],'--args',*server[1:]])
        for label, args in [('contracts',[contracts,'--format','json','diff',out/'old.contracts.json',out/'new.contracts.json']),
                            ('paulo',[diff,'diff',out/'old.paulo.json',out/'new.paulo.json','--json']),
                            ('rug-migrations',[rs,'impact','migrations',out/'old.paulo.json',out/'new.paulo.json'])]:
            run(label,args,0 if label=='rug-migrations' else 1)
        for ident, state in STORIES.items():
            for migrated,name,ok in [(False,OLD,True),(False,NEW,False),(True,NEW,True)]:
                result = tracker_test(src,migrated,name,ident)
                if ok:
                    assert (result['id'],result['state']) == (f'sc-{ident}',state)
                else:
                    assert result is None
                print(ident, 'candidate' if migrated else 'original',name,'read OK' if ok else 'unavailable as expected')
        # Apply the same trace to a stable response and to a same-shape behavioral change.
        work = work / 'after-migration'
        work.mkdir()
        (work/'config.json').write_text(json.dumps(config))
        run('canary-approved-new', [rs, 'scan', '--config', 'config.json', '--json'])
        folder = work / '.rugsnare/canary'
        folder.mkdir(parents=True, exist_ok=True)
        args = {'storyPublicId': 42}
        expected = response('tools/call', {'name': NEW, 'arguments': args}, NEW)
        trace = {'kind': 'call-trace', 'server': 'story', 'tool': NEW, 'args': args,
                 'ok': True, 'result': expected}
        (folder/'calls.jsonl').write_text(json.dumps(trace)+'\n')
        rules = [{'id':'fixture-story-42', 'tool':NEW, 'arguments':args,
                  'path':'/content/0/text', 'equals':expected['content'][0]['text']}]
        (work/'rules.json').write_text(json.dumps(rules))
        for mode, code, verdict in [('stable',0,'SAFE'), ('wrong-state',1,'DO NOT UPGRADE')]:
            label = 'canary-'+mode
            run(label,[rs,'canary','replay','--name','story','--json','--expectations','rules.json',
                       '--',sys.executable,SELF,'serve',NEW,mode],code)
            report = json.loads((out/(label+'.txt')).read_text())
            assert report['verdict'] == verdict, report
            print(label,verdict)
        print('Read-only replay complete. No hosted schema, Claude session or effective authorization was exercised.')


if __name__ == '__main__':
    if sys.argv[1:2] == ['serve']:
        serve(sys.argv[2], sys.argv[3:] == ['wrong-state'])
    else:
        main()
