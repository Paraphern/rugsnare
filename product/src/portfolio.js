import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { canonicalJson } from './hash.js';

const HELP = 'Usage: rugsnare portfolio INVENTORY.json INDEX.json [--json]';
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[ABR][0-9]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const COUNT_KEYS = ['pairs', 'changed', 'metadataOnly', 'metadataUnknown',
  'added', 'removed', 'description', 'inputSchema', 'outputSchema'];
const isRecord = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const matches = (x, re) => typeof x === 'string' && re.test(x);
const digest = value => createHash('sha256').update(value, 'utf8').digest('hex');
const valid = ok => { if (!ok) throw new Error('Invalid offline inventory or index.'); };
const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 1e7;
function date(x) {
  return matches(x, DAY) && Number.isFinite(Date.parse(x)) &&
    new Date(x).toISOString().slice(0, 10) === x;
}

function packageKey(registry, name) {
  if (typeof name !== 'string' || name.length > 512) return null;
  if (registry === 'pypi' && /^[a-z0-9](?:[a-z0-9_.-]*[a-z0-9])?$/i.test(name)) {
    name = name.toLowerCase().replace(/[-_.]+/g, '-');
  } else if (registry === 'npm' && /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(name)) {
    // Scope and spelling form part of the npm identity.
  } else if (registry === 'go' && /^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+$/.test(name)) {
    // Go module paths are case sensitive.
  } else return null;
  return digest(registry + '\n' + name);
}

// A small literal subset only. Never invoke the runner, expand variables,
// follow URLs, infer identity from server aliases, or read environment values.
function fromConfig(entry) {
  if (!isRecord(entry) || !Array.isArray(entry.args) || entry.url || entry.serverUrl) return {};
  const { command, args } = entry;
  if (command === 'npx' || command === 'npx.cmd') {
    const arg = args[Number(args[0] === '-y' || args[0] === '--yes')];
    if (typeof arg !== 'string') return {};
    const m = /^((?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*)(?:@[a-z0-9][a-z0-9._+-]*)?$/.exec(arg);
    if (m) return { registry: 'npm', package: m[1] };
  }
  if (command === 'uvx' && typeof args[0] === 'string') {
    const m = /^([a-z0-9][a-z0-9._-]*)(?:(?:==|@)[a-z0-9][a-z0-9._+-]*)?$/i.exec(args[0]);
    if (m) return { registry: 'pypi', package: m[1] };
  }
  return {};
}

function historical(h, directDate) {
  if (h === null) return null;
  valid(isRecord(h) && date(h.first) && date(h.last) && h.first <= h.last && h.last <= directDate);
  valid(COUNT_KEYS.every(k => count(h[k]) && h[k] <= h.pairs) && h.pairs > 0 &&
    h.changed + h.metadataOnly <= h.pairs && h.metadataOnly + h.metadataUnknown <= h.pairs &&
    COUNT_KEYS.slice(4).every(k => h[k] <= h.changed));
  // Do not embed arbitrary data from either input in the exported report.
  return { first: h.first, last: h.last, ...Object.fromEntries(COUNT_KEYS.map(k => [k, h[k]])) };
}

function prepare(index) {
  valid(isRecord(index) && index.format === 'rugsnare.portfolio-index/1' &&
    date(index.directDate) && matches(index.checksum, HASH) && Array.isArray(index.profiles) &&
    index.profiles.length > 0 && index.profiles.length <= 10000);
  const { checksum, ...body } = index;
  valid(digest(canonicalJson(body)) === checksum);
  const maps = { profileHash: new Map(), profileId: new Map(), package: new Map(), catalogHash: new Map() };
  function register(map, key, value) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  }
  for (const p of index.profiles) {
    valid(isRecord(p) && matches(p.id, ID) && !maps.profileId.has(p.id) &&
      matches(p.profileHash, HASH) && matches(p.catalogHash, HASH) && count(p.tools) && p.tools > 0 &&
      ['identical', 'unstable_catalog', 'not_applicable', 'auxiliary_only'].includes(p.restart) &&
      ['npm', 'pypi', 'go', 'https'].includes(p.registry) &&
      (p.registry === 'https' ? p.packageHash === null : matches(p.packageHash, HASH)));
    const row = { profileId: p.id, registry: p.registry, tools: p.tools, restart: p.restart,
      catalogHash: p.catalogHash, history: historical(p.history, index.directDate) };
    register(maps.profileId, p.id, row);
    register(maps.profileHash, p.profileHash, row);
    register(maps.catalogHash, p.catalogHash, row);
    if (p.packageHash) register(maps.package, p.registry + ':' + p.packageHash, row);
  }
  return maps;
}

function match(entry, position, maps) {
  const miss = status => ({ position, status });
  if (!isRecord(entry)) return miss('unsupported');
  const keys = [];
  for (const k of ['profileHash', 'profileId']) {
    if (!Object.hasOwn(entry, k)) continue;
    if (!matches(entry[k], k === 'profileId' ? ID : HASH)) return miss('invalid');
    keys.push([k, entry[k]]);
  }
  if (Object.hasOwn(entry, 'registry') || Object.hasOwn(entry, 'package')) {
    const hash = packageKey(entry.registry, entry.package);
    if (!hash) return miss('invalid');
    keys.push(['package', entry.registry + ':' + hash]);
  }
  if (Object.hasOwn(entry, 'catalogHash')) {
    if (!matches(entry.catalogHash, HASH)) return miss('invalid');
    // A changed catalog is an observation, never grounds to reassign an identity.
    if (!keys.length) keys.push(['catalogHash', entry.catalogHash]);
  }
  if (!keys.length) return miss('unsupported');
  const candidates = keys.map(([type, value]) => maps[type].get(value) ?? []);
  if (candidates.every(set => set.length === 0)) return miss('unmatched');
  const matchesAll = candidates[0].filter(row => candidates.every(set => set.includes(row)));
  if (!matchesAll.length) return miss('conflict');
  if (matchesAll.length > 1) return miss('ambiguous');
  const p = matchesAll[0];
  const basis = keys[0][0];
  const catalog = entry.catalogHash === undefined ? 'not_provided' :
    entry.catalogHash === p.catalogHash ? 'same' : 'different';
  if (basis === 'catalogHash') return { position, status: 'catalog_only', catalog, tools: p.tools };
  return { position, status: 'matched', basis, profileId: p.profileId, registry: p.registry,
    tools: p.tools, restart: p.restart, catalog, history: p.history };
}

export function portfolioReport(inventory, index) {
  valid(isRecord(inventory) && Object.hasOwn(inventory, 'servers') !== Object.hasOwn(inventory, 'mcpServers'));
  const entries = Array.isArray(inventory.servers) ? inventory.servers :
    isRecord(inventory.mcpServers) ? Object.values(inventory.mcpServers).map(fromConfig) : null;
  valid(entries && entries.length > 0 && entries.length <= 10000);
  const maps = prepare(index);
  const rows = entries.map((entry, i) => match(entry, i + 1, maps));
  const coverage = { entries: rows.length, matched: 0, catalog_only: 0, ambiguous: 0,
    conflict: 0, unmatched: 0, unsupported: 0, invalid: 0 };
  const profiles = new Map();
  const by = { profileHash: 0, profileId: 0, package: 0 };
  const catalogs = { same: 0, different: 0, not_provided: 0 };
  for (const row of rows) {
    coverage[row.status]++;
    if (row.status !== 'matched') continue;
    by[row.basis]++;
    catalogs[row.catalog]++;
    profiles.set(row.profileId, row.history);
  }
  const retained = [...profiles.values()].filter(Boolean);
  const total = key => retained.reduce((n, h) => n + h[key], 0);
  return { format: 'rugsnare.portfolio/1', indexChecksum: index.checksum,
    authorization: 'not_evaluated', coverage, by,
    direct: { date: index.directDate, comparableDays: null, catalogs },
    archive: { source: 'HISTOR', distinctProfiles: profiles.size, withEvidence: retained.length,
      withoutEvidence: profiles.size - retained.length, pairs: total('pairs'),
      changed: retained.length ? total('changed') : null, metadataOnly: retained.length ? total('metadataOnly') : null,
      profilesWithChanges: retained.length ? retained.filter(h => h.changed).length : null },
    rows };
}

export function formatPortfolio(report) {
  const { coverage: c, archive: a, direct: d, by } = report;
  return [
    'Offline archive comparison. No access decision or assessment of private deployments.',
    'Inventory coverage: ' + c.matched + '/' + c.entries + ' (' + by.package + ' by package only, ' +
      by.profileId + ' by ID, ' + by.profileHash + ' by profile hash).',
    'Direct ' + d.date + ' UTC: one date, no daily comparison. Catalogs among matches: ' +
      d.catalogs.same + ' equal, ' + d.catalogs.different + ' different, ' + d.catalogs.not_provided + ' absent.',
    'HISTOR: ' + a.withEvidence + '/' + a.distinctProfiles + ' distinct matched profiles with pairs. ' +
      (a.pairs ? a.changed + '/' + a.pairs + ' changed pairs, ' + a.metadataOnly + ' metadata-only.' : 'No comparable pairs.'),
    ...report.rows.map(r => '#' + r.position + ' ' + (r.status !== 'matched' ? r.status :
      r.profileId + ' by ' + r.basis + ', catalog ' + r.catalog + ', restart ' + r.restart + ', HISTOR ' +
      (r.history ? r.history.changed + '/' + r.history.pairs + ' changed, ' + r.history.metadataOnly +
        ' metadata-only (' + r.history.first + ' to ' + r.history.last + ')' : 'unmeasured')))
  ].join('\n');
}

function readLocal(path) {
  valid(typeof path === 'string' && fs.lstatSync(path).isFile());
  const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | (fs.constants.O_NOFOLLOW || 0));
  try {
    const stat = fs.fstatSync(fd);
    valid(stat.isFile() && stat.size > 0 && stat.size <= 16 * 1024 * 1024);
    const buf = Buffer.alloc(stat.size + 1);
    let at = 0;
    while (at < buf.length) {
      const n = fs.readSync(fd, buf, at, buf.length - at, null);
      if (!n) break;
      at += n;
    }
    valid(at === stat.size);
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, at)));
  } finally { fs.closeSync(fd); }
}

export function portfolioCommand(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) { console.log(HELP); return 0; }
  const json = args.includes('--json');
  const paths = args.filter(x => x !== '--json');
  if (paths.length !== 2 || args.length !== 2 + Number(json) || paths.some(p => p.startsWith('-'))) {
    console.error(HELP);
    return 2;
  }
  try {
    const report = portfolioReport(readLocal(paths[0]), readLocal(paths[1]));
    console.log(json ? JSON.stringify(report) : formatPortfolio(report));
    return 0;
  } catch {
    console.error('Cannot compare inventory. Check the local UTF-8 JSON files, size (16 MiB each) and index checksum.');
    return 2;
  }
}
