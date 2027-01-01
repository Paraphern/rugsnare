import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = process.env.RUGSNARE_CLI || fileURLToPath(new URL('../../product/src/cli.js', import.meta.url));
const approved = new URL('reviewed.json', import.meta.url);
const changed = new URL('candidate.json', import.meta.url);
const unknown = { code: 2, message: 'INCONCLUSIVE — check snapshot completeness, context and CLI' };

function snapshot(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw Error('Expected a regular file up to 1 MiB');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
  // Keep the example standalone when copied to another repository.
  // JSON.parse collapses duplicate keys, so check the member count as well.
  let members = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (quoted && text[i] === '\\') i++;
    else if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === ':') members++;
  }
  const parsed = JSON.parse(text, (_, value) => {
    if (typeof value === 'number' &&
        (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) throw Error('Invalid number');
    if (value && typeof value === 'object' && !Array.isArray(value)) members -= Object.keys(value).length;
    return value;
  });
  if (members) throw Error('Ambiguous observation');
  return parsed;
}

// Only the CLI computes the diff. This policy also rejects non-comparable reports.
function compare(before, after) {
  const dir = mkdtempSync(join(tmpdir(), 'tool-review-'));
  try {
    const pair = join(dir, 'pair.json');
    writeFileSync(pair, JSON.stringify({ mode: 'descriptors', before, after }), { mode: 0o600 });
    const cliResult = spawnSync(process.execPath, [cli, 'review', 'archive', pair, 'full'], {
      encoding: 'utf8', timeout: 15_000, maxBuffer: 8 * 1024 * 1024,
    });
    if (cliResult.error || cliResult.status !== 0) return unknown;
    const r = JSON.parse(cliResult.stdout);
    if (r.format !== 'rugsnare.archive-review/1' || r.comparability !== 'matched' ||
        r.definitionComparison?.status !== 'complete' || r.duplicates.length ||
        !['same', 'changed'].includes(r.metadata) || typeof r.summary?.observedChange !== 'boolean') return unknown;
    const code = r.summary.observedChange ? 1 : 0;
    // Keep untrusted names, descriptions and property paths out of CI logs.
    const { modified, added, removed, metadataOnly } = r.summary;
    const counts = 'modified=' + modified + ' added=' + added + ' removed=' + removed + ' metadataOnly=' + metadataOnly;
    return { code, message: (code ? 'REVIEW ' : 'CLEAN ') + counts, rows: r.rows };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function demo(before) {
  const candidate = snapshot(changed);
  const a = compare(before, before);
  const b = compare(before, candidate);
  const c = compare(before, { ...candidate, complete: false });
  assert.deepEqual([a.code, b.code, c.code], [0, 1, 2]);
  assert.deepEqual(b.rows.map(row => [row.name, row.kind, row.details.map(d => d.path)]), [
    ['quote_transfer', 'modified', ['/inputSchema/required']],
    ['read_balance', 'same', []],
  ]);
  console.log('0  ' + a.message);
  console.log('1  ' + b.message + ' (quote_transfer /inputSchema/required, read_balance unchanged)');
  console.log('2  ' + c.message);
}

try {
  if (process.argv.length !== 3) throw Error('Expected one candidate path or --demo');
  const before = snapshot(approved);
  const argument = process.argv[2];
  if (argument === '--demo') {
    demo(before);
  } else {
    const result = compare(before, snapshot(argument));
    console.log(result.message);
    process.exitCode = result.code;
  }
} catch {
  console.error(unknown.message);
  process.exitCode = unknown.code;
}
