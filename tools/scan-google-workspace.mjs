// Gemini CLI installs this extension from GitHub. Compare the two most recent
// dated preview tags using their declared launcher in the isolated scan job.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchTools } from '../product/src/rpc.js';
import { diffVersionContracts } from '../product/src/history.js';
import { toolHash, schemaHash, proseHash } from '../product/src/hash.js';

const source = 'https://github.com/gemini-cli-extensions/workspace';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', timeout: 90000 });
const refs = git('ls-remote', '--tags', '--refs', source, 'refs/tags/preview-*').trim().split('\n');
const tags = refs.map(line => line.split('refs/tags/')[1])
  .filter(tag => /^preview-\d{4}-\d{2}-\d{2}$/.test(tag)).sort().slice(-2);
if (!tags.length) throw new Error('No dated preview tags found');
const result = { package: 'github:gemini-cli-extensions/workspace', source, planned: tags.length,
  checked: 0, releases: [], unreachable: [], pairs: [], silentChanges: 0, clean: false };
let previous;
for (const tag of tags) {
  const cwd = mkdtempSync(join(tmpdir(), 'workspace-preview-'));
  try {
    git('clone', '--quiet', '--depth=1', '--branch', tag, source, cwd);
    const revision = git('-C', cwd, 'rev-parse', 'HEAD').trim();
    const config = JSON.parse(readFileSync(join(cwd, 'gemini-extension.json')));
    const launcher = config.mcpServers?.['google-workspace'];
    if (launcher?.command !== 'node' || launcher.args?.length !== 1 ||
        launcher.args[0].replaceAll('${/}', '/') !== 'scripts/start.js') throw new Error('Unsupported extension launcher');
    const listing = await fetchTools({ command: process.execPath, args: ['scripts/start.js'], cwd,
      env: { ...process.env, npm_config_audit: 'false', npm_config_fund: 'false' }, timeoutMs: 240000 });
    const tools = Object.fromEntries(listing.tools.map(t => [t.name, {
      hash: toolHash(t), schemaHash: schemaHash(t), proseHash: proseHash(t),
      description: t.description ?? '', inputSchema: t.inputSchema, annotations: t.annotations,
    }]));
    const current = { version: tag, tools };
    if (previous) {
      const findings = diffVersionContracts(previous, current);
      result.pairs.push({ from: previous.version, to: tag, findings });
      result.silentChanges += findings.length;
    }
    previous = current;
    result.checked++;
    result.releases.push({ tag, revision, toolCount: listing.tools.length });
    console.error(tag, revision, listing.tools.length, 'tools');
  } catch (e) {
    const reason = String(e.message).slice(0, 600);
    console.error(tag, reason);
    result.unreachable.push({ version: tag, reason });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
result.clean = result.pairs.length > 0 && result.silentChanges === 0;
console.log(JSON.stringify(result));
process.exitCode = result.checked === 0 ? 2 : result.silentChanges ? 1 : 0;
