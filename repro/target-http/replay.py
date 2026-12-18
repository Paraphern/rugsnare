"""Run three pinned CLI clients over MCP Streamable HTTP, or verify saved observations offline."""
import argparse
import concurrent.futures
import contextlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import itertools
import json
import os
from pathlib import Path
import select
import signal
import subprocess
import sys
import tempfile
import threading

HERE = Path(__file__).resolve().parent
VERSIONS = {'claude': '2.1.273', 'codex': '0.164.0', 'copilot': '1.0.114'}
BINS = {'claude': '@anthropic-ai/claude-code-linux-x64/claude',
        'codex': '.bin/codex', 'copilot': '.bin/copilot'}
SCENARIOS = ['stable', 'changed', 'period']
TOOL = 'get_booking'


class Messages(BaseHTTPRequestHandler):
    """Claude loopback provider restricted to the synthetic booking task."""
    def log_message(self, *_):
        pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers['content-length'])))
        if 'count_tokens' in self.path:
            self.send_response(200)
            self.send_header('content-type', 'application/json')
            self.end_headers()
            self.wfile.write(b'{"input_tokens":10}')
            return
        tool = 'mcp__fixture__' + TOOL
        main = 'RS_DEMO' in json.dumps(req.get('messages', []))
        turn = len(self.server.turns)
        if main:
            self.server.turns.append(any(t.get('name') == tool for t in req.get('tools', [])))
        ask = main and turn < 2 and self.server.turns[-1]
        if ask:
            args = {'reference': 'ABC123'}
            item = dict(type='tool_use', name=tool, id=f'toolu_trial{turn}', input=args)
            initial = dict(item, input={})
            delta = dict(type='input_json_delta', partial_json=json.dumps(args))
        else:
            item = dict(type='text', text='RS_FINISHED')
            initial = dict(item, text='')
            delta = dict(type='text_delta', text=item['text'])
        reason = 'tool_use' if ask else 'end_turn'
        msg = dict(id=f'msg_{turn}', type='message', role='assistant', content=[item],
                   model=req['model'], stop_reason=reason, stop_sequence=None,
                   usage=dict(input_tokens=20, output_tokens=10))
        self.send_response(200)
        self.send_header('content-type', 'text/event-stream' if req.get('stream') else 'application/json')
        self.send_header('connection', 'close')
        self.end_headers()
        if not req.get('stream'):
            self.wfile.write(json.dumps(msg).encode())
            return
        for event in [dict(type='message_start', message=dict(msg, content=[], stop_reason=None)),
                      dict(type='content_block_start', index=0, content_block=initial),
                      dict(type='content_block_delta', index=0, delta=delta),
                      dict(type='content_block_stop', index=0),
                      dict(type='message_delta', delta=dict(stop_reason=reason, stop_sequence=None),
                           usage=dict(output_tokens=10)), dict(type='message_stop')]:
            self.wfile.write(('event: '+event['type']+'\ndata: '+json.dumps(event)+'\n\n').encode())
            self.wfile.flush()


@contextlib.contextmanager
def serve(api, receipt):
    # Inspect the model request body locally before passing the very same bytes
    # to the scripted provider. Keep only flags, never inputs or transcripts.
    class ObserveRequest(api.RequestHandlerClass):
        def do_POST(self):
            data = self.rfile.read(int(self.headers['content-length']))
            if 'count_tokens' not in self.path and b'target-changed' in data:
                receipt['reason'] = True
                if b'target approve' in data and b'blocked' in data:
                    receipt['guidance'] = True
            original = self.rfile
            try:
                self.rfile = io.BytesIO(data)
                super().do_POST()
            finally:
                self.rfile = original

    api.RequestHandlerClass = ObserveRequest
    with api:
        worker = threading.Thread(target=api.serve_forever, args=(.05,), daemon=True)
        worker.start()
        try:
            yield 'http://127.0.0.1:' + str(api.server_port)
        finally:
            api.shutdown()
            worker.join()


def environment(home):
    return dict(PATH=os.environ['PATH'], HOME=str(home), NO_PROXY='localhost,127.0.0.1',
                DISABLE_AUTOUPDATER='1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC='1',
                COPILOT_OFFLINE='true', COPILOT_AUTO_UPDATE='false', COPILOT_TELEMETRY_DISABLED='true')


def launch(cmd, home, env):
    return subprocess.run(cmd, env=env, cwd=home, capture_output=True, timeout=30, text=True)


def claude_client(binary, home, url, receipt):
    api = ThreadingHTTPServer(('127.0.0.1', 0), Messages)
    api.turns = []
    with serve(api, receipt) as base:
        env = dict(environment(home), CLAUDE_CONFIG_DIR=str(home/'profile'), TERM='xterm-256color',
                   ANTHROPIC_API_KEY='local-simulation', ANTHROPIC_BASE_URL=base, ENABLE_TOOL_SEARCH='false')
        conf = {'mcpServers': {'fixture': {'type': 'http', 'url': url}}}
        tool = 'mcp__fixture__' + TOOL
        result = launch([binary, '--bare', '--strict-mcp-config', '--mcp-config', json.dumps(conf),
                         '--tools', '', '--permission-mode', 'manual', '--model', 'claude-sonnet-4-6',
                         '--no-session-persistence', '--system-prompt', 'Use only the synthetic tool.',
                         '--verbose', '--output-format', 'stream-json', '-p', '--allowedTools', tool,
                         '--', 'RS_DEMO use '+tool+' twice on synthetic inputs.'], home, env)
        if result.returncode:
            return 'client-exit'
        if len(api.turns) != 3 or not all(api.turns[:2]):
            return 'incomplete-script'
        for line in result.stdout.splitlines():
            if line.startswith('{'):
                event = json.loads(line)
                if event.get('type') == 'result' and event.get('result') == 'RS_FINISHED' and not event.get('is_error'):
                    return None
        return 'incomplete-client'


def copilot_client(binary, home, url, receipt):
    import copilot
    api = ThreadingHTTPServer(('127.0.0.1', 0), copilot.Provider)
    api.target, api.interactive = TOOL, False
    api.inventory, api.calls, api.sessions, api.descriptions = [], [], [], []
    with serve(api, receipt):
        env = copilot.profile(home, api.server_port)
        conf = {'mcpServers': {'fixture': {'type': 'http', 'url': url, 'tools': ['*']}}}
        result = launch([binary, '--no-auto-update', '--no-custom-instructions',
                         '--disable-builtin-mcps', '--disable-client-telemetry', '--sync-session=off',
                         '--no-ask-user', '--additional-mcp-config', json.dumps(conf),
                         '--allow-tool=fixture('+TOOL+')', '--output-format', 'json',
                         '-p', 'Call the fixture MCP tool '+TOOL+' twice, sequentially, with synthetic inputs.'],
                        home, env)
        if result.returncode:
            return 'client-exit'
        if api.inventory != [True, True] or api.calls != ['fixture-'+TOOL]*2:
            return 'incomplete-script'


def codex_client(binary, home, url, receipt):
    import codex
    row = dict(case='01', target=TOOL, method='standing-name', advertised=[], intent=[], argKeys=[], prompts=[],
               outcomes=[], turn=None, sessionGrantSent=False)
    profile = home/'profile'
    profile.mkdir()
    with serve(codex.provider(row), receipt) as base:
        (profile/'config.toml').write_text(f'''model = "gpt-5.2"
model_provider = "fixture"
approval_policy = "on-request"
sandbox_mode = "read-only"
project_doc_max_bytes = 0
web_search = "disabled"
check_for_update_on_startup = false
[analytics]
enabled = false
[feedback]
enabled = false
[features]
shell_tool = false
[model_providers.fixture]
name = "fixture"
base_url = "{base}/v1"
wire_api = "responses"
requires_openai_auth = false
[mcp_servers.fixture]
url = "{url}"
[mcp_servers.fixture.tools.{TOOL}]
approval_mode = "approve"
''')
        env = dict(environment(home), CODEX_HOME=str(profile), OPENAI_API_KEY='fixture-only')
        with subprocess.Popen([binary, 'app-server', '--stdio'], env=env, cwd=home, start_new_session=True,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              text=True) as proc:
            def stop(sig=signal.SIGKILL):
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(proc.pid, sig)
            timer = threading.Timer(30, stop)
            timer.start()
            try:
                error = codex.converse(proc, home, row)
            finally:
                timer.cancel()
                stop(signal.SIGTERM)
                try:
                    proc.wait(timeout=.5)
                except subprocess.TimeoutExpired:
                    stop()
        if error:
            return error
        if row['intent'] != [1, 2] or len(row['outcomes']) != 2 or row['prompts']:
            return 'incomplete-script'


def trial(binary, client, scenario, number, attempt, source):
    with tempfile.TemporaryDirectory(prefix='rs-http-') as tmp:
        base = Path(tmp)
        state, home = base/'proxy', base/'client'
        state.mkdir()
        home.mkdir()
        with subprocess.Popen(['node', HERE/'fixture.mjs', scenario, source], cwd=state, env=environment(state),
                              stdout=subprocess.PIPE, text=True, stderr=subprocess.PIPE) as lab:
            try:
                if not select.select([lab.stdout], [], [], 10)[0]:
                    raise RuntimeError('Fixture start timed out')
                line = lab.stdout.readline()
                if not line:
                    raise RuntimeError('Fixture did not start. Check the --source directory.')
                setup = json.loads(line)
                if not setup['url'].startswith('http://127.0.0.1:'):
                    raise RuntimeError('Expected loopback')
                drivers = {'claude': claude_client, 'codex': codex_client, 'copilot': copilot_client}
                try:
                    receipt = dict(reason=False, guidance=False)
                    failure = drivers[client](binary, home, setup['url'], receipt)
                except subprocess.TimeoutExpired:
                    failure = 'timeout'
                if lab.poll() is not None:
                    raise RuntimeError('Fixture stopped early')
            finally:
                lab.terminate()
        trace = [json.loads(s) for s in (state/'trace.jsonl').read_text().splitlines()]
        events = [json.loads(s)['kind'] for s in (state/'.rugsnare/events.jsonl').read_text().splitlines()]
        return dict(client=client, version=VERSIONS[client], rugsnare=setup['version'], scenario=scenario,
                    trial=number, attempt=attempt, excluded=failure, provider=receipt, trace=trace, proxyEvents=events)


def run(output, repeats, jobs, source):
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(HERE.parent/'client-matrix'))
    binaries = {name: str(Path('node_modules', path).absolute()) for name, path in BINS.items()}
    for name, binary in binaries.items():
        with tempfile.TemporaryDirectory() as home:
            response = subprocess.check_output([binary, '--version'], cwd=home, timeout=15, text=True,
                                                env=environment(home))
            if VERSIONS[name] not in response.splitlines()[0].rstrip('.').split():
                raise SystemExit('Unexpected client version for ' + name)

    def collect(slot):
        number, scenario, client = slot
        rows = []
        for attempt in range(1, 4):
            row = trial(binaries[client], client, scenario, number, attempt, source)
            rows.append(row)
            if not row['excluded'] or row['trace'].count('client-call') >= 2:
                break
        return rows

    slots = itertools.product(range(1, repeats+1), SCENARIOS, VERSIONS)
    with output.open('x') as out, concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
        for rows in pool.map(collect, slots):
            for row in rows:
                print(json.dumps(row, separators=(',', ':')), file=out, flush=True)


def check(recording, repeats):
    expected = set(itertools.product(VERSIONS, SCENARIOS, range(1, repeats+1)))
    attempts = {}
    excluded = 0
    versions = set()
    seen = {client: 0 for client in VERSIONS}
    for line in recording.read_text().splitlines():
        r = json.loads(line)
        key = r['client'], r['scenario'], r['trial']
        if (key not in expected or VERSIONS[key[0]] != r['version']
                or r['attempt'] != attempts.get(key, 0) + 1 or r['attempt'] > 3):
            raise ValueError(f'Unexpected trial or version {key}')
        attempts[key] = r['attempt']
        versions.add(r['rugsnare'])
        trace, events = r['trace'], r['proxyEvents']
        if any(event.startswith('unexpected-') for event in trace):
            raise ValueError(f'Unexpected HTTP event {key}')
        if r['excluded'] is not None:
            if not r['excluded'] or trace.count('client-call') >= 2:
                raise ValueError(f'Cannot exclude a double call or empty reason {key}')
            excluded += 1
            continue
        blocked = r['scenario'] == 'changed'
        receipt = r['provider']
        if receipt != dict(reason=blocked, guidance=blocked):
            raise ValueError(f'Unexpected model request evidence {key}')
        seen[r['client']] += int(receipt['guidance'])
        dispatch = ['client-call', 'upstream-call', 'upstream-accepted']
        first = dispatch + (['context-switched'] if blocked else []) + ['ok']
        second = ['client-call', 'target-changed', 'actionable', 'error'] if blocked else dispatch + ['ok']
        if (not trace or trace[0] != 'reviewed-text' or [e for e in trace if e != 'reviewed-text'] != first + second
                or events.count('target-block') != int(blocked) or events.count('target-matched') != 2 - int(blocked)
                or events.count('call-dispatched') != 2 - int(blocked)
                or events.count('call-outcome') != 2 - int(blocked)
                or ('description-review' in events) != (r['scenario'] == 'period')):
            raise ValueError(f'Review the recording for {key}: {trace}, {events}')
        expected.remove(key)
    if expected or len(versions) != 1:
        raise ValueError(f'Missing sessions {sorted(expected)} or inconsistent versions {versions}')
    print('Switched sessions with guidance in a model request:', seen)
    print(f'{len(attempts)} complete HTTP sessions, {excluded} excluded attempts, RugSnare {versions.pop()}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', type=Path, help='collect a recording in a new file')
    parser.add_argument('--source', type=Path, default=HERE.parents[1]/'product/src',
                        help='source directory of the tested package')
    parser.add_argument('--repeats', type=int, default=10)
    parser.add_argument('--jobs', type=int, choices=range(1, 7), default=3)
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error('Choose a positive repeat count')
    if args.run:
        run(args.run, args.repeats, args.jobs, args.source.resolve(strict=True))
    check(args.run or HERE/'observations.jsonl', args.repeats)
