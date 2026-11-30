import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { parseSource } from '../worker/github-source.js';
import { fetchTools } from '../product/src/rpc.js';
import { diffVersionContracts } from '../product/src/history.js';
import { toolHash, schemaHash, proseHash } from '../product/src/hash.js';

const target = process.argv[2];
const source = parseSource(target);
if (!source) throw new Error('Invalid GitHub source');
const url = 'https://github.com/' + source.repo;
const root = mkdtempSync(join(tmpdir(), 'rugsnare-source-'));
const checkout = join(root, 'git');
const result = { package: target, source: url, planned: 0, checked: 0, pairs: [], releases: [], unreachable: [], silentChanges: 0, clean: false };
const run = (cmd, args, options = {}) => execFileSync(cmd, args, {
  encoding: 'utf8', timeout: 180000, maxBuffer: 4 * 1024 * 1024, stdio: ['pipe','pipe','pipe'], ...options,
});
const git = (...args) => run('git', ['-C', checkout, ...args]).trim();
function read(rev, file) {
  try { return git('show', rev + ':' + (source.folder ? source.folder + '/' : '') + file); }
  catch { return null; }
}
function nodeLaunch(manifest, extension) {
  const pkg = JSON.parse(manifest || '{}');
  if (extension) {
    const servers = Object.values(JSON.parse(extension).mcpServers || {});
    if (servers.length !== 1) throw new Error('The extension needs one local MCP launcher. Link to a specific server folder.');
    const entry = servers[0];
    if (entry.command !== 'node' || !Array.isArray(entry.args) || !entry.args.length ||
        (entry.cwd && entry.cwd !== '${extensionPath}')) throw new Error('This Gemini launcher needs a different runtime or working directory.');
    const args = entry.args.map(a => a.replaceAll('${/}', '/').replaceAll('${extensionPath}', '/src' + (source.folder ? '/' + source.folder : '')));
    return ['node', ...args];
  }
  const bins = typeof pkg.bin === 'string' ? [pkg.bin] : Object.values(pkg.bin || {});
  if (bins.length === 1) return ['node', bins[0]];
  if (pkg.scripts?.start) return ['npm', 'start', '--silent'];
  throw new Error('No unique Node.js stdio entry point. Link to the server folder containing its package.json.');
}
function recipe(rev) {
  const python = read(rev, 'pyproject.toml');
  const manifest = read(rev, 'package.json');
  const extension = read(rev, 'gemini-extension.json');
  const workdir = '/src' + (source.folder ? '/' + source.folder : '');
  if (extension || manifest) {
    const command = nodeLaunch(manifest, extension);
    const build = manifest ? 'RUN npm install --no-audit --no-fund && npm run build --if-present\n' : '';
    return 'FROM node:22-bookworm\nCOPY . /src\nWORKDIR ' + workdir + '\n' + build + 'CMD ' + JSON.stringify(command);
  }
  if (python) {
    const scripts = JSON.parse(run('python3', ['-I', '-c', 'import sys,json,tomllib;print(json.dumps(list(tomllib.loads(sys.stdin.read()).get("project",{}).get("scripts",{}))))'], {input: python}));
    if (scripts.length !== 1 || !/^[a-z0-9][\w.-]*$/i.test(scripts[0])) throw new Error('Expected one Python console entry in [project.scripts]. Link to a specific server folder.');
    return 'FROM python:3.12-slim\nCOPY . /src\nWORKDIR ' + workdir + '\nRUN pip install --no-cache-dir .\nCMD ' + JSON.stringify([scripts[0]]);
  }
  throw new Error('No supported stdio launcher here. Link to a folder containing package.json, gemini-extension.json or pyproject.toml.');
}

async function revisions() {
  const branch = source.ref ? ['--branch', source.ref] : [];
  run('git', ['clone','--quiet','--no-checkout','--filter=blob:none','--depth=80','--no-tags',...branch,url,checkout]);
  if (!source.ref && !source.folder) {
    const response = await fetch('https://api.github.com/repos/' + source.repo + '/releases?per_page=2', {signal: AbortSignal.timeout(12000)}).catch(() => null);
    if (response?.ok) {
      const releases = (await response.json()).filter(r => !r.draft && /^[\w][\w./-]*$/.test(r.tag_name));
      if (releases.length === 2) {
        return releases.reverse().map(r => {
          git('fetch','--depth=1','origin','refs/tags/' + r.tag_name);
          return {tag:r.tag_name, revision:git('rev-parse','FETCH_HEAD^{commit}')};
        });
      }
    }
  }
  const lines = git('log','-2','--format=%H','HEAD','--',source.folder || '.');
  if (!lines) throw new Error('No revisions found for this folder in the recent branch history.');
  return lines.split('\n').reverse().map(revision => ({tag:revision.slice(0,12), revision}));
}

async function snapshot(ref) {
  const config = recipe(ref.revision);
  const dir = join(root, ref.revision);
  mkdirSync(dir, {recursive:true});
  const archive = join(root, 'source.tar');
  git('archive', '--output=' + archive, ref.revision);
  run('tar',['-xf',archive,'-C',dir]);
  const id = 'rugsnare-' + randomUUID();
  try {
    // Only the unprivileged build container sees repository install/build commands.
    run('docker',['build','--quiet','-t',id,'-f','-',dir],{input:config+'\n',timeout:240000});
    const listing = await fetchTools({command:'docker',args:['run','--name',id,'--rm','-i','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=128','--memory=768m','--cpus=1','--user=65534:65534','--tmpfs','/tmp:rw,size=64m','-e','HOME=/tmp',id],timeoutMs:45000});
    const tools = Object.fromEntries(listing.tools.map(t => [t.name,{hash:toolHash(t),schemaHash:schemaHash(t),proseHash:proseHash(t),description:t.description ?? '',inputSchema:t.inputSchema,annotations:t.annotations}]));
    return {version:ref.tag,tools,toolCount:listing.tools.length};
  } finally {
    for (const args of [['rm','-f',id],['image','rm','-f',id]]) try { run('docker',args); } catch {}
    rmSync(dir,{recursive:true,force:true});
  }
}
try {
  const refs = await revisions();
  result.planned = refs.length;
  let previous;
  for (const ref of refs) {
    try {
      const current = await snapshot(ref);
      if (previous) {
        const findings = diffVersionContracts(previous,current);
        result.pairs.push({from:previous.version,to:current.version,findings});
        result.silentChanges += findings.length;
      }
      result.releases.push({...ref,toolCount:current.toolCount});
      result.checked++;
      previous = current;
    } catch (e) {
      console.error(ref.tag, String(e.message).slice(-2000));
      const reason = e.cmd?.startsWith('docker build') ? 'Container build failed. The project may require additional dependencies or a custom build.' : String(e.message).split('\n')[0].slice(0,300);
      result.unreachable.push({version:ref.tag,reason});
    }
  }
  result.clean = result.pairs.length > 0 && result.silentChanges === 0;
} catch (e) {
  console.error(String(e.message).slice(-2000));
  result.error = 'Could not load the selected public GitHub repository, branch or release history.';
} finally { rmSync(root,{recursive:true,force:true}); }
console.log(JSON.stringify(result));
process.exitCode = result.checked ? Number(result.silentChanges > 0) : 2;
