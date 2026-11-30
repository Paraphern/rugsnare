import { cleanPackageName, guardFetch, workspaceTarget } from './outbound.js';
import { parseSource } from './github-source.js';
import { normalizePackageInput } from './history-core.js';

const help = 'Enter an npm package name, an npm package page, or a GitHub repository or folder URL.';
const invalid = (message, status = 400) => ({ error: message, status });

export async function resolveScanInput(input, request = guardFetch) {
  if (typeof input !== 'string' || input.length > 2048) return invalid(help);
  let name = input.trim();
  let repo;
  let target;
  if (/^https?:\/\//i.test(name)) {
    let url;
    try { url = new URL(name); } catch { return invalid(help); }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return invalid(help);
    if (['www.npmjs.com', 'npmjs.com'].includes(url.hostname)) {
      const match = url.pathname.match(/^\/package\/(.+?)\/?$/);
      if (!match) return invalid(help);
      try { name = decodeURIComponent(match[1]); } catch { return invalid(help); }
    } else if (url.hostname === 'github.com') {
      const match = url.pathname.match(/^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([\w.-]+)(?:\/([\w.\/-]+))?)?\/?$/);
      if (!match) return invalid(help);
      const [, owner, project, ref, rawFolder] = match;
      repo = (owner + '/' + project).toLowerCase();
      if ('github:' + repo === workspaceTarget && !ref) return { name: workspaceTarget };
      const folder = (rawFolder || '').replace(/\/$/, '');
      target = 'github:' + repo + (ref ? '/tree/' + ref + (folder ? '/' + folder : '') : '');
      if (!parseSource(target)) return invalid(help);
      if (repo === 'microsoft/mcp' && ref === 'main' && folder === 'servers/Azure.Mcp.Server') {
        name = '@azure/mcp';
      } else {
        const manifest = await request('https://raw.githubusercontent.com/' + repo + '/' + encodeURIComponent(ref || 'HEAD') + '/' +
          (folder ? folder + '/' : '') + 'package.json', {
          redirect: 'manual',
        });
        if (manifest.status === 404) return { name: target };
        if (!manifest.ok) return invalid('GitHub could not verify this folder. Try again or paste the npm package name.', 503);
        let pkg;
        try { pkg = await manifest.json(); } catch { return { name: target }; }
        if (pkg.private || !cleanPackageName(pkg.name)) return { name: target };
        name = pkg.name;
      }
    } else return invalid(help);
  } else name = normalizePackageInput(name);
  name = cleanPackageName(name);
  if (!name || name.length > 214 || name === '.' || name === '..') return invalid(help);
  const response = await request('https://registry.npmjs.org/' + encodeURIComponent(name) + '/latest', { redirect: 'manual' });
  if (response.status === 404) {
    if (target) return { name: target };
    const hint = name === 'unusual-whales-mcp' ? ' For the official server enter @unusualwhales/mcp. For the community server enter @erikmaday/unusual-whales-mcp.' : ' Check the spelling and include the @scope if present.';
    return invalid('No published npm package found for ' + name + '.' + hint, 404);
  }
  if (!response.ok) return invalid('npm could not verify this package. Please try again.', 503);
  const pkg = await response.json();
  if (pkg.name !== name) return invalid('npm returned a different package. Paste its exact npm name.');
  if (repo) {
    const source = String(pkg.repository?.url || pkg.repository || '');
    const linked = source.match(/^(?:(?:git\+)?(?:https?|git|ssh):\/\/(?:git@)?github\.com\/|git@github\.com:|github:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i);
    if (linked?.[1].toLowerCase() !== repo) return { name: target };
  }
  return { name };
}
