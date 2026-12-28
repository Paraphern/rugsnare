// Display only. The signed store and its revision are checked by the operator CLI.
const usage = 'Pipe fresh JSON from rugsnare returns list into node tools/return-review.mjs.';
const check = ok => { if (!ok) throw new Error('Invalid snapshot'); };
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 1024;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
// Quote names, including terminal and bidi controls. Never display digest-shaped values.
const label = value => JSON.stringify(value).replace(/[a-f0-9]{64,}/gi, '[hidden]')
  .replace(/[\p{Cf}\x7f-\x9f\u2028\u2029]/gu, c => '\\u{' + c.codePointAt(0).toString(16) + '}');

function summarize({ version, server, scope, accessProfile, revision, tools }, now) {
  check(version === 1 && id(server) && id(scope) && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(scope)
    && (accessProfile === null || id(accessProfile)) && Number.isSafeInteger(revision) && revision >= 0
    && Array.isArray(tools) && tools.length <= 10000);
  const names = new Set(), fresh = [], pending = [];
  for (const row of tools) {
    const { tool, held, reviewable, observedAt } = row;
    check(id(tool) && !names.has(tool) && typeof held === 'boolean' && typeof reviewable === 'boolean');
    names.add(tool);
    if (!reviewable) {
      check(!('confirm' in row || 'contract' in row || 'observedAt' in row));
      if (held) pending.push(label(tool));
      continue;
    }
    check(held && digest(row.confirm) && digest(row.contract) && typeof observedAt === 'string');
    const seen = Date.parse(observedAt);
    check(Number.isFinite(seen) && new Date(seen).toISOString() === observedAt);
    // Mirror the five-minute observation window. A scope update may invalidate it sooner.
    const age = now - seen;
    if (age < 0 || age > 300000) pending.push(label(tool));
    else fresh.push({ tool: label(tool), seconds: Math.ceil((300000 - age) / 1000) });
  }
  fresh.sort((a, b) => a.seconds - b.seconds);
  return [
    `Server ${label(server)}   Scope ${label(scope)}   Profile ${label(accessProfile)}   Revision ${revision}`,
    `${fresh.length + pending.length} held of ${tools.length} tracked`,
    ...(fresh.length ? ['Reviewable in this snapshot · remaining time at most',
      ...fresh.map(row => `  ${row.seconds}s  ${row.tool}`)] : []),
    ...(pending.length ? ['Check the signed definition and refresh the full catalog',
      ...pending.map(name => '  ' + name)] : []),
    'Read-only summary. Run returns list again before each individual review.',
  ].join('\n');
}

async function readSnapshot() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    check(size <= 4 * 1024 * 1024);
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

if (process.argv.length !== 2 || process.stdin.isTTY) {
  console.error(usage);
  process.exitCode = 2;
} else {
  try {
    console.log(summarize(await readSnapshot(), Date.now()));
  } catch {
    // Parser errors can include the private input. Only emit a fixed diagnostic.
    console.error('Cannot read this snapshot. ' + usage);
    process.exitCode = 2;
  }
}
