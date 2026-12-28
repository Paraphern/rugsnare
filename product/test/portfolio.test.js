import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { canonicalJson } from '../src/hash.js';
import { portfolioReport, formatPortfolio } from '../src/portfolio.js';

const sha = x => createHash('sha256').update(x).digest('hex');
const hist = { pairs: 7, changed: 2, metadataOnly: 1, metadataUnknown: 3, first: '2026-01-01',
  last: '2026-01-05', added: 1, removed: 0, description: 2, inputSchema: 1, outputSchema: 0 };
function index(edit = () => {}) {
  const profile = (id, registry, name, catalog, history) => ({ id, registry,
    profileHash: sha(id), packageHash: name ? sha(registry + '\n' + name) : null,
    catalogHash: sha(catalog), tools: 9, restart: 'identical', history });
  const result = { format: 'rugsnare.portfolio-index/1', directDate: '2026-01-08', profiles: [
    profile('A001', 'npm', '@demo/one', 'one', null),
    profile('B001', 'pypi', 'sample-server', 'two', hist),
    profile('A005', 'https', null, 'one', null)
  ] };
  edit(result);
  return { ...result, checksum: sha(canonicalJson(result)) };
}
const run = (servers, source = index()) => portfolioReport({ servers }, source);

test('separates package, profile, and catalog evidence, and counts historical pairs only once', () => {
  const r = run([{ registry: 'pypi', package: 'Sample__Server' }, { profileId: 'B001' },
    { profileHash: sha('B001'), catalogHash: sha('other') }, { profileId: 'A001', catalogHash: sha('one') }]);
  assert.deepEqual(r.by, { package: 1, profileId: 2, profileHash: 1 });
  assert.equal(r.archive.distinctProfiles, 2);
  assert.equal(r.archive.withoutEvidence, 1);
  assert.equal(r.archive.changed, 2);
  assert.equal(r.archive.pairs, 7);
  assert.equal(r.archive.metadataOnly, 1);
  assert.equal(r.rows[3].history, null);
  assert.equal(r.direct.comparableDays, null);
  assert.deepEqual(r.direct.catalogs, { same: 1, different: 1, not_provided: 2 });
  assert.equal(r.authorization, 'not_evaluated');
});

test('missing history never implies zero changes, catalog matches never grant identity', () => {
  const r = run([{ profileId: 'A001' }, { catalogHash: sha('one') }, { catalogHash: sha('two') }]);
  assert.deepEqual(r.rows.map(x => x.status), ['matched', 'ambiguous', 'catalog_only']);
  assert.equal(r.archive.changed, null);
  assert.equal(r.rows[2].profileId, undefined);
  assert.equal(r.rows[2].history, undefined);
  assert.match(formatPortfolio(r), /No comparable pairs/);
});

test('conflicts, invalid selectors, absent identity, exact npm scope and cross-registry spelling', () => {
  const r = run([{ profileId: 'B001', profileHash: sha('A001') },
    { profileId: 'B001', package: 'other', registry: 'npm' },
    { profileId: 'A001', catalogHash: 'invalid' }, { url: 'https://secret.test' },
    { package: 'one', registry: 'npm' }, { package: 'sample-server', registry: 'npm' },
    { package: '@demo/one', registry: 'npm' }]);
  assert.deepEqual(r.rows.map(x => x.status),
    ['conflict', 'conflict', 'invalid', 'unsupported', 'unmatched', 'unmatched', 'matched']);
  assert.equal(r.coverage.entries, 7);
});

test('multiple profiles for one package require independent identity, not a catalog guess', () => {
  const source = index(i => i.profiles.push({ ...i.profiles[0], id: 'B002', profileHash: sha('B002') }));
  const base = { registry: 'npm', package: '@demo/one' };
  const r = run([base, { ...base, catalogHash: sha('one') }, { ...base, profileId: 'B002' }], source);
  assert.deepEqual(r.rows.map(x => x.status), ['ambiguous', 'ambiguous', 'matched']);
});

test('literal runner arguments only, no execution, private fields stay out of both reports', () => {
  const r = portfolioReport({ mcpServers: {
    secret1: { command: 'npx', args: ['-y', '@demo/one@1.2.3', '--secret'], env: { KEY: 'secret' } },
    secret2: { command: 'uvx', args: ['Sample.Server==1.0'] },
    secret3: { command: 'npx', args: ['--package', '@demo/one'] },
    secret4: { command: 'sh', args: ['-c', 'echo secret'] },
    secret5: { url: 'https://secret.test', headers: { Authorization: 'secret' } }
  } }, index());
  assert.equal(r.coverage.matched, 2);
  assert.equal(r.coverage.unsupported, 3);
  assert.doesNotMatch(JSON.stringify(r) + formatPortfolio(r), /secret|demo|Sample|https:|Authorization/);
});

test('rejects duplicate IDs, corrupted checksums and inconsistent counts', () => {
  const modified = index();
  modified.profiles[1].tools++;
  const bad = [modified, index(i => i.profiles.push(i.profiles[0])),
    index(i => { i.profiles[1].history = { ...hist, changed: 8 }; }),
    index(i => { i.directDate = '2026-02-31'; })];
  for (const item of bad) assert.throws(() => run([{ profileId: 'A001' }], item));
  for (const data of [{}, { servers: [] }, { servers: [{}], mcpServers: {} }])
    assert.throws(() => portfolioReport(data, index()));
});

test('CLI reports via stdout, hides paths and parse errors, and writes nothing', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'portfolio-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const command = (...args) => spawnSync(process.execPath, [cli, 'portfolio', ...args], { cwd, encoding: 'utf8' });
  writeFileSync(join(cwd, 'index.json'), JSON.stringify(index()));
  writeFileSync(join(cwd, 'secret.json'), JSON.stringify({ servers: [{ profileId: 'A001', name: 'secret' }] }));
  const ok = command('secret.json', 'index.json', '--json');
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).coverage.matched, 1);
  assert.doesNotMatch(ok.stdout + ok.stderr, /secret/);
  writeFileSync(join(cwd, 'secret.json'), '{"secret":');
  for (const path of ['secret.json', 'missing-secret.json']) {
    const bad = command(path, 'index.json');
    assert.equal(bad.status, 2);
    assert.equal(bad.stdout, '');
    assert.doesNotMatch(bad.stderr, /secret/);
  }
  assert.deepEqual(readdirSync(cwd).sort(), ['index.json', 'secret.json']);
});
