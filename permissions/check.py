"""Offline, run from RugSnare checkout. All writes are in a fresh temporary copy."""
import json, os, selectors, shutil, subprocess, tempfile
from pathlib import Path

import errno, stat, hashlib
if not __debug__ or os.geteuid() == 0:
    raise RuntimeError("Run as a non-root user with assertions enabled.")
cases = {"chmod-000": ("revocation-state-unavailable", "ok")}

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
    publish(empty)
    rules.chmod(0o600)
    start = rules.stat()
    digest = hashlib.sha256(rules.read_bytes()).hexdigest()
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
        rules.chmod(0o000)
        try:
            assert stat.S_IMODE(rules.stat().st_mode) == 0
            try:
                rules.read_bytes()
            except PermissionError as exc:
                assert exc.errno == errno.EACCES
                failure = errno.errorcode[exc.errno]
            else:
                raise RuntimeError("Expected read to fail, check effective privileges.")
            node_probe = """
                const fs=require('node:fs')
                if(process.geteuid()===0) process.exit(1)
                try { fs.readFileSync(process.argv[1]) }
                catch(e) { if(e.code==='EACCES'){ console.log(e.code); process.exit(0) } }
                process.exit(1)
            """
            node_error = subprocess.check_output(['node','-e',node_probe,rules],text=True).strip()
            assert node_error == 'EACCES'
            second = call(4)
            assert second['error']['code'] == -32603
        finally:
            rules.chmod(0o600)
        assert rules.stat().st_ino == start.st_ino
        assert rules.stat().st_mtime_ns == start.st_mtime_ns
        assert stat.S_IMODE(rules.stat().st_mode) == 0o600
        assert hashlib.sha256(rules.read_bytes()).hexdigest() == digest
        assert rules.read_text() == empty
        third = call(5)
        assert (second['status'], third['status']) == cases[scenario]
        assert second['received']==1+(second['status']=='ok')
        assert third['received']==second['received']+(third['status']=='ok')
        print(json.dumps(dict(scenario=scenario,trial=trial,non_root=True,modes=["0600","0000","0600"],python_read=failure,node_read=node_error,unchanged=True,sha256=digest,first=first,second=second,third=third)))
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
