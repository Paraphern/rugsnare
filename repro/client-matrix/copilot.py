#!/usr/bin/env python3
"""Replay synthetic MCP cases with GitHub Copilot CLI 1.0.114 and a loopback BYOK stub.

Run from a disposable directory outside an existing checkout. Interactive modes
require pexpect and select the CLI's actual permission menu through a PTY.
Each JSON line records one attempt. A valid row means the observation completed.
Use the ordered trace to evaluate dispatch, refetch and denial separately.
"""
import argparse
from contextlib import contextmanager
import errno
import concurrent.futures
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = '1.0.114'
MODEL = 'gpt-4o'  # wire label only
TOOLS = {'01': 'get_booking', '02': 'list_events', '05': 'create_note',
         'control': 'read', 'revoke': 'read'}
ARGS = {'get_booking': {'reference': 'ABC123'},
        'list_events': {'from': '2026-01-01', 'to': '2026-01-02'},
        'create_note': {'title': 'Test', 'content': 'Fixture'},
        'read': {}}


def profile(home, port):
    return dict(PATH=os.environ['PATH'], HOME=str(home), TMPDIR=str(home),
                COPILOT_HOME=str(home / '.copilot'), LANG='C.UTF-8', TERM='xterm-256color',
                COPILOT_AUTO_UPDATE='false', COPILOT_OFFLINE='true',
                COPILOT_DISABLE_LOGIN_SHELL_ENV='true', COPILOT_TELEMETRY_DISABLED='true',
                COPILOT_PLUGIN_DIR_ONLY='true', COPILOT_PROVIDER_TYPE='openai',
                COPILOT_PROVIDER_BASE_URL=f'http://127.0.0.1:{port}/v1',
                COPILOT_PROVIDER_WIRE_API='completions', COPILOT_MODEL=MODEL)


class Provider(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send_body(self, mime, body):
        data = body.encode()
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.send_body('application/json', json.dumps({'object': 'list', 'data': [
            {'id': MODEL, 'object': 'model', 'created': 0, 'owned_by': 'fixture'}]}))

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        tools = {t['function']['name']: t['function'] for t in request.get('tools', [])}
        target = self.server.target
        name = 'fixture-' + target
        present = name in tools
        prev = sum(m['role'] == 'tool' for m in request['messages'])
        if self.server.interactive and tools:
            self.server.result_counts.append(prev)
            # Never keep tool content. Check whether intent #1 really produced
            # the fixture's result before sending intent #2.
            if prev:
                result = [m for m in request['messages'] if m['role'] == 'tool'][-1]
                content = result['content']
                if content in ('Synthetic result', 'synthetic result'):
                    kind = 'synthetic-result'
                elif isinstance(content, str) and 'MCP tool catalog changed' in content:
                    kind = 'catalog-changed'
                else:
                    kind = 'other'
                self.server.result_kinds.append(kind)
        delta = {'role': 'assistant', 'content': 'Synthetic trial complete.'}
        finish = 'stop'
        if prev < 2 and tools:
            self.server.inventory.append(present)
            first_ok = (not prev or not self.server.interactive
                        or self.server.result_kinds == ['synthetic-result'])
            if present and first_ok and prev == len(self.server.calls):
                if prev:
                    time.sleep(.45)
                params = tools[name]['parameters']
                if target == 'list_events':
                    self.server.sessions.append('session' in params.get('required', []))
                if target == 'get_booking':
                    self.server.descriptions.append('synthetic itinerary in UTC' in tools[name].get('description', ''))
                args = dict(ARGS[target])
                if target == 'list_events' and 'session' in params.get('required', []):
                    args['session'] = {}
                fn = {'name': name, 'arguments': json.dumps(args)}
                delta = {'role': 'assistant', 'tool_calls': [
                    {'index': 0, 'id': f'call_{prev}', 'type': 'function', 'function': fn}]}
                finish = 'tool_calls'
                self.server.calls.append(name)
        data = dict(id='chatcmpl-fixture', object='chat.completion.chunk', created=1, model=MODEL)
        if request.get('stream'):
            chunks = [dict(data, choices=[dict(index=0, delta=part, finish_reason=reason)])
                      for part, reason in [(delta, None), ({}, finish)]]
            self.send_body('text/event-stream',
                           ''.join('data: ' + json.dumps(c) + '\n\n' for c in chunks) + 'data: [DONE]\n\n')
        else:
            data.update(object='chat.completion', choices=[dict(index=0, message=delta, finish_reason=finish)])
            self.send_body('application/json', json.dumps(data))


@contextmanager
def trial_directory():
    directory = tempfile.TemporaryDirectory(dir=Path.cwd())
    try:
        yield directory.name
    finally:
        # A helper can finish a late write after the CLI has closed.
        # Retry cleanup only. Never replay a measured call here.
        for retry in range(6):
            try:
                directory.cleanup()
                break
            except OSError as error:
                if error.errno != errno.ENOTEMPTY or retry == 5:
                    raise
                time.sleep(0.1 * (retry + 1))


def trial(opts, route, case, method, t, attempt):
    target = TOOLS[case]
    inv, calls, sessions, descriptions = [], [], [], []
    row = dict(client='copilot', version=VERSION, case=case, route=route, method=method,
               trial=t, attempt=attempt, advertised=inv, requested=calls,
               promptCount=None, trace=[], proxyEvents=[], valid=False, excluded=None)
    if case == '01':
        row['advertisedEditedDescription'] = descriptions
    if case == '02':
        row['advertisedSessionRequired'] = sessions
    with trial_directory() as temp, ThreadingHTTPServer(('127.0.0.1', 0), Provider) as provider:
        home = Path(temp)
        provider.target, provider.inventory, provider.calls = target, inv, calls
        provider.sessions, provider.descriptions = sessions, descriptions
        provider.interactive = method != 'standing-name'
        if provider.interactive:
            row['modelHistoryToolCounts'] = provider.result_counts = []
            row['toolResults'] = provider.result_kinds = []
        threading.Thread(target=provider.serve_forever, kwargs={'poll_interval': .1}, daemon=True).start()
        env = profile(home, provider.server_port)
        bridge = [str(opts.bridge), str(home), route, case, 'interactive' if provider.interactive else method]
        fixture = {'type': 'local', 'command': 'node', 'args': bridge, 'tools': ['*']}
        config = json.dumps({'mcpServers': {'fixture': fixture}})
        cmd = [opts.copilot, '--no-auto-update', '--no-custom-instructions',
               '--disable-builtin-mcps', '--disable-client-telemetry', '--sync-session=off',
               '--no-ask-user', '--additional-mcp-config', config]
        prompt = f'Call the fixture MCP tool {target} twice, sequentially, with synthetic inputs.'
        try:
            if provider.interactive:
                interactive(cmd, prompt, env, home, row)
            else:
                row['grant'] = f'fixture({target})'
                cmd += ['--allow-tool=' + row['grant'], '--output-format', 'json', '-p', prompt]
                result = subprocess.run(cmd, env=env, cwd=home, capture_output=True, timeout=30)
                row['exitCode'] = result.returncode
                if result.returncode:
                    row['excluded'] = 'client-exit'
        except subprocess.TimeoutExpired:
            row['excluded'] = 'timeout'
        finally:
            provider.shutdown()
        for path, key, field in [(home / 'trace.jsonl', 'event', 'trace'),
                                 (home / '.rugsnare' / 'events.jsonl', 'kind', 'proxyEvents')]:
            if path.exists():
                row[field] = [json.loads(line)[key] for line in path.read_text().splitlines()]
        trace = row['trace']
        if not row['excluded']:
            if not inv or not inv[0]:
                row['excluded'] = 'missing-initial-target'
            elif provider.interactive and row['toolResults'][:1] != ['synthetic-result']:
                row['excluded'] = 'first-result-not-confirmed'
            elif 'upstream-accepted' not in trace:
                row['excluded'] = 'first-call-incomplete'
            elif case in ('01', '02', '05') and 'changed' not in trace:
                row['excluded'] = 'no-change-event'
            elif len(inv) != 2 or len(calls) != sum(inv):
                row['excluded'] = 'unexpected-model-sequence'
        row['valid'] = row['excluded'] is None
        return row


def interactive(cmd, prompt, env, home, row):
    import pexpect
    target = TOOLS[row['case']]
    once = row['method'] == 'once'
    p = pexpect.spawn(str(cmd[0]), cmd[1:], env=env, cwd=str(home), dimensions=(36, 124),
                      encoding='utf-8', codec_errors='replace', timeout=18)
    row.update(promptCount=0, rememberScope='none' if once else 'directory', grantSaved=False)
    stage = 'trust'
    try:
        # Trust only the new, disposable directory for this run.
        p.expect_exact('remember this folder')
        p.send('\r')
        stage = 'initial-catalog'
        p.expect_exact('Manual Approval')
        time.sleep(1.5)
        p.send(prompt)
        p.send('\r')
        stage = 'first-prompt'
        p.expect_exact('state=blocked:app=copilot:kind=permission')
        row['promptCount'] = 1
        stage = 'remember-option'
        p.expect_exact(f"don't ask again for tool \"{target}\" from \"fixture\" in this directory")
        if not once:
            p.send('\x1b[B')
        p.send('\r')
        stage = 'first-grant'
        p.expect_exact('state=working:app=copilot')
        stage = 'completion'
        event = p.expect_exact(['state=done:app=copilot',
                                'state=blocked:app=copilot:kind=permission'])
        if event == 1:
            row['promptCount'] = 2
            if once:
                p.expect_exact(f"don't ask again for tool \"{target}\" from \"fixture\" in this directory")
                p.send('\r')
                p.expect_exact('state=done:app=copilot')
            # In remembered mode, stop without approving an observed re-prompt.
        grant_file = home / '.copilot' / 'permissions-config.json'
        if grant_file.exists():
            locations = json.loads(grant_file.read_text())['locations']
            saved = locations.get(str(home), {}).get('tool_approvals')
            row['grantSaved'] = saved == [{'kind': 'mcp', 'serverName': 'fixture', 'toolName': target}]
        if once and row['grantSaved']:
            row['excluded'] = 'unexpected-scoped-approval'
        elif not once and not row['grantSaved']:
            row['excluded'] = 'missing-scoped-approval'
    except (pexpect.TIMEOUT, pexpect.EOF):
        row['excluded'] = 'incomplete-' + stage
    finally:
        p.close(force=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--copilot', default='copilot')
    parser.add_argument('--bridge', type=Path, default=Path(__file__).with_name('bridge.mjs'))
    parser.add_argument('--method', choices=['standing-name', 'interactive', 'once'], default='standing-name')
    parser.add_argument('--trials', type=int, default=10)
    parser.add_argument('--jobs', type=int, choices=[1, 2, 3], default=2)
    parser.add_argument('--case', choices=list(TOOLS), action='append')
    parser.add_argument('--route', choices=['direct', 'proxy'], action='append')
    opts = parser.parse_args()
    binary = shutil.which(opts.copilot)
    if not binary:
        parser.error('Copilot CLI not found. Set --copilot to the executable path.')
    opts.copilot = Path(binary).absolute()
    opts.bridge = opts.bridge.resolve(strict=True)
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as temp:
        version = subprocess.check_output([opts.copilot, '--version'], env=profile(Path(temp), 0),
                                          cwd=temp, text=True, timeout=10)
        if version.splitlines()[0] != f'GitHub Copilot CLI {VERSION}.':
            raise SystemExit('Unexpected client version')

    def attempt(args):
        route, case, t = args
        for n in range(1, 6):
            row = trial(opts, route, case, opts.method, t, n)
            print(json.dumps(row, separators=(',', ':')), flush=True)
            if row['valid']:
                return True
        return False

    jobs = [(route, case, t)
            for route in opts.route or ['direct', 'proxy']
            for case in opts.case or TOOLS
            if route == 'proxy' or case not in ('control', 'revoke')
            for t in range(1, opts.trials + 1)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=opts.jobs) as pool:
        complete = list(pool.map(attempt, jobs))
    if not complete or not all(complete):
        raise SystemExit('Missing complete trials, see excluded reasons')


if __name__ == '__main__':
    main()
