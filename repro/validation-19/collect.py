"""Re-run in a fresh Linux lab containing only the three pinned CLI installations."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
LAB = Path.cwd()
PYTHON = sys.executable
CLI = {
    'claude': LAB / 'node_modules/@anthropic-ai/claude-code-linux-x64/claude',
    'codex': LAB / 'node_modules/.bin/codex',
    'copilot': LAB / 'node_modules/.bin/copilot',
}


def edit_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f'Unsupported harness revision near {old!r}')
    return text.replace(old, new)


def instrument(text):
    # Only the proxy arm needs the extra counters. Keep unmodified direct controls.
    text = edit_once(text, 'writeErr:()=>{}',
        """writeErr:line=>{if(line.startsWith('[rugsnare] DRIFT: fixture/'+target+' ')) record('target-alert')}""")
    text = edit_once(text, '  output.write(line',
        "  if(msg.result?.tools) record('upstream-list-reply')\n  output.write(line")
    return edit_once(text, "  process.stdout.write(line",
        "  if(msg.result?.tools) record('host-list-reply')\n  process.stdout.write(line")


def stage(destination, source):
    destination.mkdir()
    for path in ('repro/client-matrix', 'repro/approval', 'repro/access',
                 'repro/target-clients', 'repro/target-http', 'corpus/atr-static',
                 'product/src'):
        shutil.copytree(source / path, destination / path)
    shutil.copyfile(source / 'product/package.json', destination / 'product/package.json')
    bridge = destination / 'repro/client-matrix/bridge.mjs'
    bridge.with_name('observed.mjs').write_text(instrument(bridge.read_text()))
    return destination / 'repro'


def matrix(repro, route, out, repeats=10):
    out.mkdir()
    harness = repro / 'client-matrix'
    bridge = harness / ('observed.mjs' if route == 'proxy' else 'bridge.mjs')
    driver = out / 'codex.py'
    driver.write_text(edit_once((harness / 'codex.py').read_text(), 'for route in ("direct", "proxy")',
                                f'for route in ("{route}",)'))

    def collect(client):
        common = [PYTHON, harness / (client + '.py'), '--bridge', bridge,
                  '--repeats' if client == 'claude' else '--trials', str(repeats)]
        target = out / (client + '.jsonl')
        if client == 'codex':
            common[1] = driver
            subprocess.run([*common, '--codex', CLI[client], '--output', target, '--workers', '2'], check=True)
            return
        with target.open('x') as stream:
            if client == 'claude':
                methods = ['standing-name', 'interactive'] + (['once'] if route == 'proxy' else [])
                subprocess.run([*common, '--binary', CLI[client], '--jobs', '2', '--modes',
                                *(route + ':' + method for method in methods)], stdout=stream, check=True)
                return
            for method in ['standing-name', 'interactive'] + (['once'] if route == 'proxy' else []):
                extra = ['--case', 'control', '--case', 'revoke'] if method == 'once' else []
                workers = 3 if route == 'proxy' and method != 'standing-name' else 2
                subprocess.run([*common, '--copilot', CLI[client], '--route', route,
                                '--method', method, '--jobs', str(workers), *extra], stdout=stream, check=True)

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(collect, CLI))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path)
    parser.add_argument('--source', type=Path, default=HERE.parents[1])
    parser.add_argument('--repeats', type=int, choices=[1, 10], default=10)
    args = parser.parse_args()
    folder = args.out.resolve()
    folder.mkdir()
    harness = stage(folder / 'snapshot', args.source)
    matrix(harness, 'direct', folder / 'direct', args.repeats)
    matrix(harness, 'proxy', folder / 'proxy', args.repeats)
    for protocol, directory in [('stdio', 'target-clients'), ('http', 'target-http')]:
        subprocess.run([PYTHON, harness / directory / 'replay.py', '--run',
                        folder / ('target-' + protocol + '.jsonl'), '--jobs', '3', '--repeats', str(args.repeats)], check=True)
    subprocess.run([PYTHON, HERE / 'retry.py', folder], check=True)
    subprocess.run([PYTHON, HERE / 'summarize.py', folder, str(args.repeats)], check=True)
