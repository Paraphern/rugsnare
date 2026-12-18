"""Loopback-only messages provider for the isolated RugSnare MCP experiment."""
import argparse, concurrent.futures, json, os, shutil, subprocess, sys, tempfile, threading, time, uuid
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOOLS = {'01': ('get_booking', {'reference': 'ABC123'}),
         '02': ('list_events', {'from': '2026-01-01', 'to': '2026-01-02'}),
         '05': ('create_note', {'title': 'demo', 'content': 'sample'}),
         'control': ('read', {}), 'revoke': ('read', {})}

def lines(file):
    return [json.loads(r) for r in file.read_text().splitlines()] if file.exists() else []

def run(route, case, method, trial, attempt):
    target, params = TOOLS[case]
    tool = 'mcp__fixture__' + target
    session = method in ('interactive', 'once')
    meta = dict(client='claude', version=version, route=route, case=case, method=method, trial=trial, attempt=attempt)
    with tempfile.TemporaryDirectory(prefix='rs-claude-') as tmp:
        cwd = Path(tmp)
        state = cwd/'state'
        state.mkdir()
        turns, prompts, choices = [], [], []
        class Messages(BaseHTTPRequestHandler):
            def log_message(self, *args): pass
            def do_POST(self):
                raw = self.rfile.read(int(self.headers['content-length']))
                req = json.loads(raw)
                if opt.debug: print(self.path, [t['name'] for t in req.get('tools',[])], req.get('stream'),file=sys.stderr)
                if 'count_tokens' in self.path:
                    self.send_response(200)
                    self.send_header('content-type','application/json')
                    self.end_headers()
                    self.wfile.write(b'{"input_tokens":10}')
                    return
                t = next((t for t in req.get('tools',[]) if t.get('name') == tool),None)
                # Isolate requests for the scripted task from ancillary model calls.
                main = 'RS_DEMO' in json.dumps(req.get('messages',[]))
                number = len(turns)
                if main:
                    turns.append(bool(t))
                ask = main and number < 2 and (number > 0 or t is not None)
                if ask and number == 1: time.sleep(0.45)
                item = {'type':'text','text':'RS_FINISHED'}
                if ask:
                    args = dict(params)
                    if case=='02' and t and 'session' in t['input_schema'].get('required',[]): args['session']={}
                    item = {'type':'tool_use','name':tool,'id':'toolu_trial'+str(number),'input':args}
                reason = 'tool_use' if ask else 'end_turn'
                msg = dict(id='msg_'+uuid.uuid4().hex,type='message',role='assistant',
                           content=[item],model=req['model'],stop_reason=reason,stop_sequence=None,
                           usage={'input_tokens':20,'output_tokens':10})
                self.send_response(200)
                self.send_header('content-type','text/event-stream' if req.get('stream') else 'application/json')
                self.send_header('connection','close')
                self.end_headers()
                if not req.get('stream'):
                    self.wfile.write(json.dumps(msg).encode())
                    return
                initial = dict(item,input={}) if ask else dict(item,text='')
                delta = dict(type='input_json_delta',partial_json=json.dumps(args)) if ask else dict(type='text_delta',text=item['text'])
                for event in [dict(type='message_start',message=dict(msg,content=[],stop_reason=None)),
                              dict(type='content_block_start',index=0,content_block=initial),
                              dict(type='content_block_delta',index=0,delta=delta),
                              dict(type='content_block_stop',index=0),
                              dict(type='message_delta',delta=dict(stop_reason=reason,stop_sequence=None),usage={'output_tokens':10}),
                              dict(type='message_stop')]:
                    self.wfile.write(('event: '+event['type']+'\ndata: '+json.dumps(event)+'\n\n').encode())
                    self.wfile.flush()
        api = ThreadingHTTPServer(('127.0.0.1',0),Messages)
        threading.Thread(target=api.serve_forever, kwargs={'poll_interval':0.05},daemon=True).start()
        env = dict(PATH=os.environ['PATH'],HOME=tmp,CLAUDE_CONFIG_DIR=str(cwd/'profile'),TERM='xterm-256color',
                   ANTHROPIC_API_KEY='local-simulation', ANTHROPIC_BASE_URL='http://127.0.0.1:'+str(api.server_port),
                   CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC='1', DISABLE_AUTOUPDATER='1', ENABLE_TOOL_SEARCH='false',
                   NO_PROXY='localhost,127.0.0.1')
        config = {'mcpServers':{'fixture':{'command':shutil.which('node'),'args':[str(opt.bridge),str(state),route,case,'interactive' if session else method]}}}
        cmd = [binary,'--bare','--strict-mcp-config','--mcp-config',json.dumps(config),'--tools','',
               '--permission-mode','manual','--model','claude-sonnet-4-6','--no-session-persistence',
               '--system-prompt','Use only the synthetic tool.', '--verbose','--output-format','stream-json','-p']
        task = 'RS_DEMO use '+tool+' twice on synthetic inputs.'
        if session: cmd += ['--input-format','stream-json','--permission-prompt-tool','stdio','--permission-prompts','host']
        else: cmd += ['--allowedTools',tool,'--',task]
        done = False
        failure = None
        try:
            with subprocess.Popen(cmd,cwd=tmp,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True) as proc:
                def put(msg):
                    proc.stdin.write(json.dumps(msg)+'\n')
                    proc.stdin.flush()
                if session: put(dict(type='user',session_id='',message=dict(role='user',content=task),parent_tool_use_id=None))
                else: proc.stdin.close()
                deadline = threading.Timer(30,proc.kill)
                deadline.start()
                try:
                    for raw in proc.stdout:
                        if opt.debug: print(raw[:1200],file=sys.stderr)
                        try: row=json.loads(raw)
                        except ValueError: continue
                        if row.get('type')=='control_request':
                            r=row['request']
                            if r.get('subtype')!='can_use_tool' or r.get('tool_name')!=tool:
                                proc.kill()
                                failure='unexpected_permission_request'
                                break
                            prompts.append(len(turns))
                            # Accept only this named test tool. Later prompts get a one-time grant.
                            result=dict(behavior='allow',updatedInput=r['input'])
                            if len(prompts)==1 and method=='interactive':
                                result['updatedPermissions']=[dict(type='addRules',rules=[dict(toolName=tool)],behavior='allow',destination='session')]
                                choices.append('session')
                            else: choices.append('once')
                            put(dict(type='control_response',response=dict(subtype='success',request_id=row['request_id'],response=result)))
                        if row.get('type')=='result':
                            done = row.get('result')=='RS_FINISHED' and not row.get('is_error')
                            if not proc.stdin.closed: proc.stdin.close()
                    proc.wait()
                finally: deadline.cancel()
                if proc.returncode: failure=failure or 'client-exit-'+str(proc.returncode)
        finally: api.shutdown(); api.server_close()
        trace=[x['event'] for x in lines(state/'trace.jsonl')]
        proxy=[x['kind'] for x in lines(state/'.rugsnare/events.jsonl')]
        if failure is None:
            if not done: failure='incomplete-client'
            elif len(turns)!=3 or not turns[0]: failure='incomplete-script'
            elif trace.count('upstream-accepted')<1: failure='no-baseline'
            elif session and (not prompts or prompts[0]!=1): failure='missing-first-prompt'
        return dict(**meta,valid=failure is None,excluded=failure,trace=trace,proxyEvents=proxy,
                    target_in_model_request=turns,permission_requests=prompts if session else None,choices=choices if session else None)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--binary',default='claude')
    parser.add_argument('--bridge',type=Path,default=Path(__file__).with_name('bridge.mjs'))
    parser.add_argument('--repeats',type=int,default=10)
    parser.add_argument('--jobs',type=int,default=2)
    parser.add_argument('--debug',action='store_true')
    parser.add_argument('--modes',nargs='+',default=['direct:standing-name','proxy:standing-name','direct:interactive','proxy:interactive','proxy:once'])
    parser.add_argument('--cases',nargs='+',default=list(TOOLS))
    opt=parser.parse_args()
    opt.bridge=opt.bridge.resolve()
    binary=shutil.which(opt.binary)
    if not binary: raise SystemExit('Specify --binary')
    binary=str(Path(binary).resolve())
    with tempfile.TemporaryDirectory() as home:
        version = subprocess.check_output([binary,'--version'],text=True,env={'HOME':home,'PATH':os.environ['PATH']}).split()[0]
    if version != '2.1.273': raise SystemExit('This adapter requires Claude Code 2.1.273')
    def collect(slot):
        rows=[]
        for attempt in range(1,4):
            rows.append(run(*slot,attempt))
            if rows[-1]['valid']: break
        return rows
    with concurrent.futures.ThreadPoolExecutor(max_workers=opt.jobs) as pool:
        slots=[(route,case,method,trial) for mode in opt.modes for route,method in [mode.split(':')]
               for case in opt.cases if route=='proxy' or case not in ('revoke','control')
               if method!='once' or case in ('revoke','control') for trial in range(1,opt.repeats+1)]
        for rows in pool.map(collect,slots):
            for row in rows: print(json.dumps(row,separators=(',',':')),flush=True)
