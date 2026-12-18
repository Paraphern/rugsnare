"""Local upgrade and contention checks against two already installed CLI packages."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess as sp
from tempfile import TemporaryDirectory
from threading import Barrier

SERVER = str(Path(__file__).resolve().parents[1] / 'target-guard' / 'server.mjs')
PERMIT = ['target','approve','fixture','mark_processed','workspaceId','blue','--once']
PROXY = ['--name','fixture','--mode','enforce','--target-mode','enforce','--','node',SERVER]
LIST = {'jsonrpc':'2.0','id':1,'method':'tools/list'}
CALL = {'jsonrpc':'2.0','id':2,'method':'tools/call',
        'params':{'name':'mark_processed','arguments':{'item':'ITEM-1','workspaceId':'blue'}}}


def verify(old, new, work):
    env = {'HOME': str(work), 'PATH': os.environ['PATH'], 'USERPROFILE': str(work)}
    config = work / 'servers.json'
    config.write_text(json.dumps({'mcpServers': {'fixture': {'command':'node','args':[SERVER]}}}))
    original = config.read_bytes()
    options = ['--config',config.name]
    def run(cli, args, expected=0):
        p = sp.run(['node',cli,*args], cwd=work, env=env, text=True, capture_output=True, timeout=15)
        if p.returncode != expected:
            raise RuntimeError(f'{args[0]} returned {p.returncode}, expected {expected}. {p.stderr}')
        return p.stdout

    def snapshot():
        return {p.name:p.read_bytes() for p in (work/'.rugsnare').glob('pins.*')}

    def race_call(barrier):
        # The two proxies share the operator directory but start separate upstreams.
        proc = sp.Popen(['node',new,'run',*PROXY], cwd=work, env=env, text=True,
                        stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE)
        try:
            proc.stdin.write(json.dumps(LIST)+'\n')
            proc.stdin.flush()
            assert json.loads(proc.stdout.readline())['result']['tools'][0]['name']=='mark_processed'
            barrier.wait(timeout=10)
            out,err = proc.communicate(json.dumps(CALL)+'\n',timeout=10)
            assert proc.returncode==0, err
            answer=json.loads(out)
            assert answer['id']==2
            if 'error' in answer:
                assert answer['error']['data']['outcome']=='blocked'
                return answer['error']['data']['reason']
            assert answer['result']['content'][0]['text']=='Recorded'
            return 'recorded'
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()

    assert run(old,['--version']).strip()=='rugsnare 1.7.3'
    assert run(new,['--version']).strip()=='rugsnare 1.8.0'
    run(old,['scan',*options])
    run(old,['receipts','sign'])
    run(old,['scan',*options])
    run(old,['diff',*options])
    before=snapshot()
    assert set(before)=={'pins.json','pins.sig','pins.pub.pem'}
    assert 'Signature verified' in run(new,['migrate','check'])
    digest=run(new,['migrate','backup']).strip().splitlines()[-1]
    report=json.loads(run(new,['diff',*options,'--json'],1))
    sarif=json.loads(run(new,['diff',*options,'--sarif'],1))
    assert report[0]['verdicts'][0]['driftType']=='POLICY'
    assert sarif['runs'][0]['results'][0]['ruleId']=='RS005'
    (work/'failed.json').write_text(json.dumps({'mcpServers': {'fixture': {'command':'node','args':['missing.mjs']}}}))
    run(new,['scan','--config','failed.json'],2)
    run(new,PERMIT,2)
    assert snapshot()==before
    (work/'.mcp.json').write_bytes(original)
    run(new,['wrap','fixture','--mode','enforce','--target-mode','enforce'],2)
    assert (work/'.mcp.json').read_bytes()==original
    run(new,['run','--name','fixture','--','node',SERVER,'--mode','enforce'],2)
    assert json.loads(run(new,['scan',*options,'--json']))['backup']==digest
    run(new,['diff',*options])
    run(new,PERMIT)
    run(new,['doctor','--runtime',*PROXY])
    assert not (work/'.rugsnare/target-uses').exists()
    print('Signed upgrade, failed scan preservation, policy reports and preflight passed')
    with ThreadPoolExecutor(max_workers=2) as pool:
        for i in range(10):
            if i:
                run(new,PERMIT)
            barrier=Barrier(2)
            pair=[pool.submit(race_call,barrier) for _ in range(2)]
            assert sorted(p.result(timeout=22) for p in pair)==['recorded','target-consumed']
            assert len((work/'requests.jsonl').read_text().splitlines())==i+1
    assert race_call(Barrier(1))=='target-consumed'
    print('10 races, 10 server calls, 10 denials, replay denied after restart')
    run(new,['migrate','rollback',digest,'--confirm'])
    assert before==snapshot()
    run(old,['diff',*options])
    run(new,['scan',*options])
    assert race_call(Barrier(1))=='target-consumed'
    assert len((work/'requests.jsonl').read_text().splitlines())==10
    print('Byte-exact rollback, old CLI comparison and reservation after re-upgrade passed')


if __name__=='__main__':
    if not __debug__:
        raise SystemExit('Run without Python optimization so assertions are active.')
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('old',type=Path,help='installed 1.7.3 package directory')
    parser.add_argument('new',type=Path,help='installed 1.8.0 package directory')
    args=parser.parse_args()
    with TemporaryDirectory() as work:
        verify(args.old.resolve()/'src/cli.js',args.new.resolve()/'src/cli.js',Path(work))
