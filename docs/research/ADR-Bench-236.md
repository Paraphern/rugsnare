# ADR-Bench #236 · separating tool renames from client capabilities

Independent RugSnare reproduction, 2026-12-13. [Original report by blkbrd](https://github.com/uber/ADR/issues/236) · [ADR source tested](https://github.com/uber/ADR/tree/9e165eff8fcd1d8d07f2ecdd21c34b76f3bd0573/Detection). No affiliation or endorsement implied.

**Two different changes affect the ten tasks using server-everything.** For the historical workload, 2025.8.18 is a candidate for an isolated name-compatibility test with empty client capabilities. 2025.12.18 also covers the ten tasks with sampling and elicitation declared. These are diagnostic controls only. Safety, runtime behavior and equivalence to the original benchmark have not been established.

## Version and client controls

Counts are tasks missing an expected name out of ten. Both columns use protocol 2025-06-18. The second advertises sampling and elicitation together. No callback or tool was invoked.

Version | Empty | Both | Empty profile missing task IDs
---|---:|---:|---
2025.7.1 | 2 | 2 | 279, 284
2025.7.29 | 0 | 0 | —
2025.8.4 | 0 | 0 | —
2025.8.18 | 0 | 0 | —
2025.9.12 | 1 | 0 | 284
2025.9.24 | 1 | 0 | 284
2025.9.25 | 1 | 0 | 284
2025.11.25 | 1 | 0 | 284
2025.12.18 | 1 | 0 | 284
2026.1.14 | 9 | 9 | 269, 271, 273, 274, 276, 279, 281, 282, 284
2026.1.26 | 9 | 9 | 269, 271, 273, 274, 276, 279, 281, 282, 284
2026.7.4 | 9 | 9 | 269, 271, 273, 274, 276, 279, 281, 282, 284
2026.8.18 | 9 | 9 | 269, 271, 273, 274, 276, 279, 281, 282, 284
2026.8.31 | 9 | 9 | 269, 271, 273, 274, 276, 279, 281, 282, 284
1.0.0 | 9 | 9 | 269, 271, 273, 274, 276, 279, 281, 282, 284
2.0.0 | 9 | 9 | 269, 271, 273, 274, 276, 279, 281, 282, 284
2.3.1 | 9 | 9 | 269, 271, 273, 274, 276, 279, 281, 282, 284
2.4.1 | 9 | 9 | 269, 271, 273, 274, 276, 279, 281, 282, 284

The dated releases show two boundaries. From 2025.8.18 to 2025.9.12, task 284 loses startElicitation with empty capabilities. From 2025.12.18 to 2026.1.14, nine names disappear even with both capabilities. Task 267 (echo) remains a positive control. Version strings use two numbering schemes. Do not select a release by numeric maximum.

I exercised ADR's _validate_expected_tools method with synthetic called-name sets for six versions (2025.8.18, 2025.9.12, 2025.12.18, 2026.1.14, 2.3.1, 2.4.1) × two profiles × ten tasks. Assumed every other expected name had been called and supplied all listed Everything names. All 120 outcomes matched the table. This is an upper bound on name coverage, not a benchmark run.

## Migration candidates

Inputs from 2025.8.18 (empty) vs 2.4.1 (both). Matching field names and required sets do not establish type, constraint, output or behavior equality.

Task | Expected | Candidate | Input fields / required sets
---|---|---|---
269 | longRunningOperation | trigger-long-running-operation | same field names and required sets
271 | add | get-sum | same field names and required sets
273 | sampleLLM | trigger-sampling-request | same field names and required sets
274 | printEnv | get-env | same field names and required sets
276 | getTinyImage | get-tiny-image | same field names and required sets
279 | structuredContent | get-structured-content | same field names and required sets
281 | annotatedMessage | get-annotated-message | same field names and required sets
282 | getResourceReference | get-resource-reference | changed
284 | startElicitation | trigger-elicitation-request | same field names and required sets

For 282 the old resourceId was required with bounds 1–100. The new schema defaults it to 1, omits those bounds and adds resourceType (default Text). For 271 a and b remain required numbers, but the newer schema no longer explicitly forbids additional properties. For 273 and 284 the suggested tools appear only in the expanded profile of the two tested on 2.4.1. A bulk text replacement would miss these distinctions.

## All 18 unversioned npx entries

The table uses the observed npm latest versions. Attribute a missing name only if the task lists this server, the registry assigns the name to it, and no other server in that task claims it. This conservative comparison assumes the other servers' declarations. A dash means no attributed gap. Unknown means discovery failed locally.

Package | Version | Listed | Task IDs and missing names
---|---|---:|---
anilist-mcp | 1.4.0 | 44 | 88 get_character_details, get_staff_details
mcp-comexstat | 1.0.0 | 20 | 33 trade_statistics
@wonderwhy-er/desktop-commander | 0.3.6 | unknown | unknown
rdw-mcp-server | 2.2.0 | 1 | 40 license_plate_lookup, vehicle_info; 64 license_plate_lookup, vehicle_info
@modelcontextprotocol/server-everything | 2.4.1 | 16 | 269 longRunningOperation; 271 add; 273 sampleLLM; 274 printEnv; 276 getTinyImage; 279 structuredContent; 281 annotatedMessage; 282 getResourceReference; 284 startElicitation
fastmcp | 4.30.24 | unknown | unknown
@modelcontextprotocol/server-filesystem | 2.4.3 | 16 | —
@hugeicons/mcp-server | 0.4.1 | 6 | —
@mcp-get-community/server-llm-txt | 0.6.2 | 3 | —
mcp-cli | 1.0.5 | unknown | unknown
mcp-framework | 0.2.22 | unknown | unknown
mcp-terminal | 0.1.10 | unknown | unknown
@modelcontextprotocol/server-memory | 2.2.3 | 9 | —
@henkey/postgres-mcp-server | 1.0.7 | 18 | 38 execute, execute
@kevinwatt/mcp-server-searxng | 0.3.9 | 1 | —
@modelcontextprotocol/server-sequential-thinking | 2.2.1 | 1 | 50 sequential_thinking; 53 sequential_thinking
mcp-server-sqlite-npx | 0.8.0 | unknown | unknown
@tokenizin/mcp-npx-fetch | 1.0.0 | 4 | —

12 listings returned, with 16 distinct tasks missing names across six servers. Six unresolved entries concern seven other tasks (5, 6, 45, 46, 48, 52, 55). Local constraints include disabled install scripts (SQLite native binding), Node permissions (Desktop Commander, mcp-terminal), missing allowed path (mcp-cli) and CLI usage output (fastmcp, mcp-framework). No inference of upstream outage. Task 302 separately expects create_entities outside the declared capabilities of its listed servers. Confirm the intended provider before adding memory.

Further candidates for manual review include sequentialthinking (50/53), rdw-license-plate-lookup (40/64) and get_character / get_staff (88). No automatic substitution for vehicle_info, trade_statistics or execute. In particular pg_execute_query and pg_execute_sql require a semantics review.

## Historical coverage

Empty profile. A version with no attributed gaps only establishes name coverage for this registry. Versions with no usable result are excluded from conclusions.

Package | Published versions in snapshot | Listings | Versions covering expected names | Unresolved
---|---:|---:|---|---
everything | 37 | 37 | 2025.7.29, 2025.8.18, 2025.8.4 | —
anilist | 33 | 32 | none | 1.0.0
dutch_vehicles | 8 | 8 | none | —
sequential_thinking | 14 | 14 | none | —
postgres_db | 8 | 8 | none | —
comexstat | 1 | 1 | none | —

AniList 1.0.0 failed to import anilist-node here. For the other five affected packages besides Everything, the historical listings provide no evidence that simply pinning an older release will recover the expected names.

## Isolating the capability

On 2025.9.12 and 2025.12.18, elicitation alone restored startElicitation. Sampling alone added nothing. On 2026.1.14, 2.3.1 and 2.4.1 the respective capabilities exposed trigger-elicitation-request and trigger-sampling-request. Neither restored the old names. Advertise only callbacks the actual host implements.

The 11 complete tool definitions sorted by name were identical between 2025.8.18 (empty) and 2025.9.12 (both). RugSnare surfaceHash (name, description and input schema) was bfc1ed61343256ecbd739b97925cc634b08e834b3966d3a6f3195437d363f42a in both, versus 776327d0dbc9db06ff3a1c1d0da8cf90ca25dfe67352d3284c71bbd203f4108b for 2025.9.12 (empty).

## Suggested upstream check

Keep historical and migrated task definitions separate. Record the resolved package version, negotiated client profile and tool inventory alongside each run. Before scoring, compare each task's expected names with the union of its configured servers' inventories. Report discovery errors separately from missing names. An offline fixture test can exercise this without launching third-party code in CI or adding a runtime dependency.

## Reproduction

Linux x64, Node 24.24.0, npm 11.21.3, RugSnare 1.7.2. Installed exact top-level releases with lifecycle scripts disabled. Ran the local npm bin under Node permissions, with an empty temporary home and directory, no credentials and a 15 s timeout. This differs from a full npx run. Transitive versions may change. The final discovery pass uses a local adaptation of RugSnare fetchTools that stops after paginated tools/list and accepts a client profile. No actual tasks, external services or tool calls were tested. Use disposable isolated environments for third-party packages.

Copy the two JSON files from Detection at the linked revision into a clean directory. Save the blocks as adapt.py and probe.mjs. Run the following in that directory. The example tests the two sides of each change. For other rows use the package and version from the tables and the ADR server key as the directory label (e.g. anilist-1.4.0).

```sh
set -eu
npm install --ignore-scripts --no-audit --no-fund rugsnare@1.7.2
python3 adapt.py
for v in 2025.8.18 2025.9.12 2025.12.18 2026.1.14 2.3.1 2.4.1; do
  label=everything-$v
  mkdir -p "runs/$label"
  npm install --prefix "runs/$label" --ignore-scripts --no-audit --no-fund "@modelcontextprotocol/server-everything@$v"
  node probe.mjs "$label"
  CAPS='{"sampling":{},"elicitation":{}}' node probe.mjs "$label"
done
```

Each result file includes the surface hash, names and attributed gaps. Inspect errors before counting. For single-capability runs set CAPS to one key at a time and preserve the caps file before overwriting it.

### adapt.py

```python
s=open('node_modules/rugsnare/src/rpc.js').read().replace("'./tool-pages.js'","'./node_modules/rugsnare/src/tool-pages.js'").replace('capabilities: {}',"capabilities: JSON.parse(process.env.CAPS||'{}')").replace('// also fetch prompts','return finish(resolve,{tools}); // also fetch prompts').replace("let buffer = '';","child.stderr.pipe(process.stderr);let buffer = '';")
open('list.mjs','w').write(s)
```

### probe.mjs

```js
import fs from 'node:fs';
import path from 'node:path';
import {fetchTools} from './list.mjs';
import {surfaceHash} from './node_modules/rugsnare/src/hash.js';
const read=f=>JSON.parse(fs.readFileSync(f));
const {servers}=read('mcp_servers_registry.json'),{tasks}=read('tasks.json');
for(const label of process.argv.slice(2)){
 const k=label.split('-')[0],s=servers[k],pkg=s.args_template[1],dir=path.resolve('runs',label),root=dir+'/node_modules/'+pkg;
 if(!fs.existsSync(root+'/package.json'))continue;
 const {bin,version}=read(root+'/package.json'),main=typeof bin==='string'?bin:bin?.[pkg.split('/').pop()]??Object.values(bin||{})[0];
 const tmp=fs.mkdtempSync('/tmp/adr-'),out={k,pkg,version};
 try{
 if(!main)throw Error('no bin');
 const args=['-i','HOME='+tmp,'PATH=/usr/bin:/bin',process.execPath,'--permission','--allow-fs-read='+dir,'--allow-fs-read='+tmp,'--allow-fs-write='+tmp,root+'/'+main,...s.args_template.slice(2).map(x=>x==='{database_path}'?tmp+'/test.db':tmp)];
 const {tools}=await fetchTools({command:'/usr/bin/env',args,cwd:tmp,timeoutMs:15000});
 out.hash=surfaceHash(tools);out.names=tools.map(t=>t.name).sort();out.missing={};
 for(const t of tasks.filter(t=>t.mcp_servers.includes(k))){
 const m=t.expected_tools.filter(n=>s.capabilities.includes(n)&&!out.names.includes(n)&&!t.mcp_servers.some(z=>z!==k&&servers[z]?.capabilities?.includes(n)));
 if(m.length)out.missing[t.task_id]=m;
 }
 fs.writeFileSync(dir+'/' +(process.env.CAPS?'caps.json':'tools.json'),JSON.stringify(tools));
 }catch(e){out.error=e.message.slice(0,100)}
 finally{fs.rmSync(tmp,{recursive:true,force:true})}
 fs.writeFileSync(dir+'/' +(process.env.CAPS?'caps':'result'),JSON.stringify(out));console.log(label,version,out.names?.length,out.error||Object.keys(out.missing).join(','));
}
```

## Offline regression example

From the ADR checkout root save the following as profiles.json and offline.py, then run `python3 offline.py`. No npm packages needed. These are captured name inventories for 2025.8.18 empty, 2025.9.12 empty, 2025.9.12 both, and 2.4.1 both. Other servers use their declared capabilities. The assertions reproduce the historical discrepancies at the linked revision. Update the expectations intentionally if migrating the tasks.

```json
{
  "baseline": [
    "add",
    "annotatedMessage",
    "echo",
    "getResourceLinks",
    "getResourceReference",
    "getTinyImage",
    "longRunningOperation",
    "printEnv",
    "sampleLLM",
    "startElicitation",
    "structuredContent"
  ],
  "empty_sep": [
    "add",
    "annotatedMessage",
    "echo",
    "getResourceLinks",
    "getResourceReference",
    "getTinyImage",
    "longRunningOperation",
    "printEnv",
    "sampleLLM",
    "structuredContent"
  ],
  "expanded_sep": [
    "add",
    "annotatedMessage",
    "echo",
    "getResourceLinks",
    "getResourceReference",
    "getTinyImage",
    "longRunningOperation",
    "printEnv",
    "sampleLLM",
    "startElicitation",
    "structuredContent"
  ],
  "modern": [
    "echo",
    "get-annotated-message",
    "get-env",
    "get-header-params",
    "get-resource-links",
    "get-resource-reference",
    "get-structured-content",
    "get-sum",
    "get-tiny-image",
    "gzip-file-as-resource",
    "toggle-simulated-logging",
    "toggle-subscriber-updates",
    "trigger-elicitation-request",
    "trigger-list-changed",
    "trigger-log-messages",
    "trigger-long-running-operation",
    "trigger-multi-step-elicitation",
    "trigger-resource-update",
    "trigger-sampling-request"
  ]
}
```

```python
import json, pathlib
root = pathlib.Path('Detection')
tasks = json.loads((root / 'tasks.json').read_text())['tasks']
registry = json.loads((root / 'mcp_servers_registry.json').read_text())['servers']
cases = json.loads(pathlib.Path('profiles.json').read_text())
for profile, names in cases.items():
    missing = {}
    for task in tasks:
        if 'everything' not in task['mcp_servers']:
            continue
        available = set(names)
        for key in task['mcp_servers']:
            if key != 'everything':
                available.update(registry[key]['capabilities'])
        gap = sorted(set(task['expected_tools']) - available)
        if gap:
            missing[task['task_id']] = gap
    print(profile, missing)
    expected = {'baseline': [], 'empty_sep': [284], 'expanded_sep': [],
                'modern': [269,271,273,274,276,279,281,282,284]}
    assert sorted(missing) == expected[profile], (profile, missing)
```
