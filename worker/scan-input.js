import { cleanPackageName, guardFetch, workspaceTarget } from './outbound.js';
import { normalizePackageInput } from './history-core.js';

const help = 'Enter an npm package name, an npm package page, or a GitHub repository or folder URL.';
const missingManifest = 'No published npm package could be identified here. Paste its npm package page or a link to the package folder.';
const invalid = (message, status = 400) => ({ error: message, status });

export async function resolveScanInput(input, request = guardFetch) {
  if (typeof input !== 'string' || input.length > 2048) return invalid(help);
  let name = input.trim();
  let repo;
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
      if (repo === 'microsoft/mcp' && ref === 'main' && folder === 'servers/Azure.Mcp.Server') {
        name = '@azure/mcp';
      } else {
        const manifest = await request('https://raw.githubusercontent.com/' + repo + '/' + encodeURIComponent(ref || 'HEAD') + '/' +
          (folder ? folder + '/' : '') + 'package.json', {
          redirect: 'manual',
        });
        if (manifest.status === 404) return invalid(missingManifest);
        if (!manifest.ok) return invalid('GitHub could not verify this folder. Try again or paste the npm package name.', 503);
        let pkg;
        try { pkg = await manifest.json(); } catch { return invalid(missingManifest); }
        if (pkg.private || !cleanPackageName(pkg.name)) return invalid(missingManifest);
        name = pkg.name;
      }
    } else return invalid(help);
  } else name = normalizePackageInput(name);
  name = cleanPackageName(name);
  if (!name || name.length > 214 || name === '.' || name === '..') return invalid(help);
  const response = await request('https://registry.npmjs.org/' + encodeURIComponent(name) + '/latest', { redirect: 'manual' });
  if (response.status === 404) {
    const hint = name === 'unusual-whales-mcp' ? ' For the official server enter @unusualwhales/mcp. For the community server enter @erikmaday/unusual-whales-mcp.' : ' Check the spelling and include the @scope if present.';
    return invalid('No published npm package found for ' + name + '.' + hint, 404);
  }
  if (!response.ok) return invalid('npm could not verify this package. Please try again.', 503);
  const pkg = await response.json();
  if (pkg.name !== name) return invalid('npm returned a different package. Paste its exact npm name.');
  if (repo) {
    const source = String(pkg.repository?.url || pkg.repository || '');
    const linked = source.match(/^(?:(?:git\+)?(?:https?|git|ssh):\/\/(?:git@)?github\.com\/|git@github\.com:|github:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i);
    if (linked?.[1].toLowerCase() !== repo) return invalid('npm does not confirm that this package belongs to the linked repository. Paste the npm package name to scan it.');
  }
  return { name };
}
