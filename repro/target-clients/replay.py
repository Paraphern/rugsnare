"""Run from a disposable folder containing the three pinned clients, or check the recording."""
import argparse
import concurrent.futures
import importlib.util
import itertools
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
VERSIONS = {'claude': '2.1.273', 'codex': '0.164.0', 'copilot': '1.0.114'}
SCENARIOS = ['stable', 'changed', 'period']
sys.dont_write_bytecode = True


def adapter(name):
    path = HERE.parent / 'client-matrix' / (name + '.py')
    spec = importlib.util.spec_from_file_location(name, path)
    driver = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(driver)
    return driver


def run(output, repeats, jobs):
    binaries = {'claude': 'node_modules/@anthropic-ai/claude-code-linux-x64/claude',
                'codex': 'node_modules/.bin/codex', 'copilot': 'node_modules/.bin/copilot'}
    binaries = {name: str(Path(path).absolute()) for name, path in binaries.items()}
    for name, binary in binaries.items():
        with tempfile.TemporaryDirectory() as home:
            response = subprocess.check_output([binary, '--version'], cwd=home, timeout=15, text=True,
                env={'HOME': home, 'PATH': os.environ['PATH'], 'COPILOT_OFFLINE': 'true',
                     'COPILOT_AUTO_UPDATE': 'false', 'COPILOT_TELEMETRY_DISABLED': 'true'})
            if VERSIONS[name] not in response.splitlines()[0].rstrip('.').split():
                raise SystemExit('Unexpected client version for ' + name)
    with output.open('x') as out, tempfile.TemporaryDirectory() as directory:
        bridges = {}
        for scenario in SCENARIOS:
            launch = Path(directory) / (scenario + '.mjs')
            launch.write_text('import {run} from ' + json.dumps((HERE / 'bridge.mjs').as_uri())
                              + '\nrun(' + json.dumps(scenario) + ')\n')
            bridges[scenario] = launch
        drivers = {}
        for name, scenario in itertools.product(VERSIONS, SCENARIOS):
            driver = adapter(name)
            opts = SimpleNamespace(bridge=bridges[scenario], debug=False, version=VERSIONS[name], **binaries)
            if name == 'claude':
                driver.binary, driver.opt, driver.version = binaries[name], opts, VERSIONS[name]
            drivers[name, scenario] = (driver, opts)

        def collect(slot):
            name, scenario, trial = slot
            driver, opts = drivers[name, scenario]
            rows = []
            for attempt in range(1, 4):
                args = ('proxy', '01', 'standing-name', trial, attempt)
                if name == 'claude':
                    r = driver.run(*args)
                elif name == 'codex':
                    r = driver.run(opts, *args)
                else:
                    r = driver.trial(opts, *args)
                row = {k: r[k] for k in ('client', 'version', 'trial', 'attempt', 'valid', 'excluded', 'trace', 'proxyEvents')}
                rows.append(dict(scenario=scenario, **row))
                if row['valid']:
                    break
            return rows

        slots = itertools.product(range(1, repeats + 1), SCENARIOS, VERSIONS)
        with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
            for rows in pool.map(collect, ((n, s, t) for t, s, n in slots)):
                for row in rows:
                    print(json.dumps(row, separators=(',', ':')), file=out, flush=True)


def check(recording, repeats):
    expected = set(itertools.product(VERSIONS, SCENARIOS, range(1, repeats+1)))
    attempts = {}
    excluded = 0
    for line in recording.read_text().splitlines():
        r = json.loads(line)
        key = r['client'], r['scenario'], r['trial']
        if (key not in expected or VERSIONS[key[0]] != r['version']
                or r['attempt'] != attempts.get(key, 0) + 1):
            raise ValueError(f'Unexpected trial or version {key}')
        attempts[key] = r['attempt']
        if r['valid'] is False and r['excluded']:
            excluded += 1
            continue
        if r['valid'] is not True or r['excluded'] is not None:
            raise ValueError(f'Inconsistent completion {key}')
        trace, events = r['trace'], r['proxyEvents']
        blocked = r['scenario'] == 'changed'
        dispatch = ['client-call', 'upstream-call', 'upstream-accepted']
        first = dispatch + (['context-switched'] if blocked else []) + ['ok', 'changed']
        second = ['client-call', 'target-changed', 'actionable', 'error'] if blocked else dispatch + ['ok']
        if (not trace or trace[0] != 'reviewed-text' or [e for e in trace if e != 'reviewed-text'] != first + second
                or events.count('target-block') != int(blocked) or events.count('target-matched') != 2 - int(blocked)
                or events.count('call-dispatched') != 2 - int(blocked)
                or ('description-review' in events) != (r['scenario'] == 'period')):
            raise ValueError(f'Review the recording for {key}: {trace}, {events}')
        expected.remove(key)
    if expected:
        raise ValueError(f'Missing sessions {sorted(expected)}')
    print(f'{len(attempts)} complete sessions, {excluded} excluded attempts')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', type=Path, help='collect a new recording into a new file')
    parser.add_argument('--repeats', type=int, default=10)
    parser.add_argument('--jobs', type=int, choices=range(1, 7), default=3)
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error('Choose a positive repeat count')
    if args.run:
        run(args.run, args.repeats, args.jobs)
    check(args.run or HERE / 'observations.jsonl', args.repeats)
