"""Offline, run from RugSnare checkout. All writes are in a fresh temporary copy."""
import json, os, selectors, shutil, subprocess, tempfile
from pathlib import Path

cases = {
    "never-present": ("ok", "ok"),
    "valid-empty": ("ok", "ok"),
    "deleted": ("revocation-state-unavailable", "ok"),
    "broken-json": ("revocation-state-unavailable", "ok"),
    "invalid-schema": ("revocation-state-unavailable", "ok"),
    "explicit-deny": ("tool-revoked", "tool-revoked")
}

def run(base, scenario, trial):
    state = base / (scenario + str(trial))
    state.mkdir()
    harness = base / 'repro/access'
    subprocess.run(['node', harness / 'seed.mjs', state], check=True, cwd=state)
    rules = state / '.rugsnare/revocations.json'
    log = state / 'dispatches.jsonl'
    def publish(text):
        temp = rules.with_suffix('.tmp')
        temp.write_text(text)
        temp.replace(rules)
    empty = '{"version":1,"revoked":[]}'
    assert not rules.exists()
    if scenario != 'never-present':
        publish(empty)
    proc = subprocess.Popen(['node', base/'product/src/cli.js', 'run', '--name', 'fixture',
                             '--mode', 'enforce', '--approval-max-age', '60', '--',
                             'node', harness / 'stub.mjs', 'control', state],
                             cwd=state, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             text=True)
    try:
        def rpc(num, method, params):
            msg = dict(jsonrpc='2.0', id=num, method=method, params=params)
            print(json.dumps(msg), file=proc.stdin, flush=True)
            with selectors.DefaultSelector() as sel:
                sel.register(proc.stdout,selectors.EVENT_READ)
                if not sel.select(6):
                    raise TimeoutError(method)
                response = json.loads(proc.stdout.readline())
                assert response['id'] == num
                return response
        def call(num):
            answer = rpc(num, 'tools/call', {'name':'read','arguments':{}})
            count = [json.loads(x)['count'] for x in log.read_text().splitlines()]
            assert count == list(range(1, len(count)+1))
            if 'error' in answer:
                error = answer['error']
                assert error['data']['outcome'] == 'blocked'
                return dict(received=len(count), status=error['data']['reason'], error=error)
            assert answer['result']['content'][0]['text'] == 'synthetic result'
            return dict(received=len(count), status='ok')
        assert 'result' in rpc(1,'initialize',{})
        assert rpc(2,'tools/list',{})['result']['tools'][0]['name']=='read'
        first = call(3)
        assert first == dict(received=1,status='ok')
        if scenario=='deleted':
            rules.unlink()
        elif scenario=='broken-json':
            publish('{"version":1,"revoked":[')
        elif scenario=='invalid-schema':
            publish('{"version":1,"revoked":{}}')
        elif scenario=='explicit-deny':
            publish('{"version":1,"revoked":[{"server":"fixture","tool":"read"}]}')
        second = call(4)
        if scenario not in ('never-present','valid-empty'):
            publish(empty)
        third = call(5)
        assert (second['status'], third['status']) == cases[scenario]
        assert second['received']==1+(second['status']=='ok')
        assert third['received']==second['received']+(third['status']=='ok')
        print(json.dumps(dict(scenario=scenario,trial=trial,first=first,second=second,third=third)))
    finally:
        proc.stdin.close()
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        proc.stdout.close()

with tempfile.TemporaryDirectory() as work:
    base = Path(work).resolve()
    for folder in ('product', 'repro/access'):
        shutil.copytree(folder, base / folder)
    assert json.loads((base/'product/package.json').read_text())['version']=='1.8.0'
    for trial in range(1, 4):
        for scenario in cases:
            run(base, scenario, trial)
