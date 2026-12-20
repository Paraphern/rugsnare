// Run from the repository root with a local webmcp-common-tools checkout.
// No browser, network, tool execution, or writes.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { toolHash } from '../../product/src/hash.js';
import { compareTools, pinTool } from '../../product/src/pins.js';

assert(process.argv[2], 'Pass the path to the catalog checkout');
const root = resolve(process.argv[2]);
const catalog = JSON.parse(await readFile(resolve(root, 'dist/catalog.json'), 'utf8'));
const { registerDomainTools } = await import(pathToFileURL(resolve(root, 'runtime/register.js')));
const totals = { domains: 0, tools: 0, flatOutputLoss: 0, nestedBlock: 0,
  restoredFlatUnchanged: 0, oneOutputMutationPerDomain: 0 };

for (const { id, tools } of catalog.domains) {
  const pins = { tools: Object.create(null) };
  const captured = [];
  const stub = { registerTool({ execute, ...init }) { captured.push(init); } };
  const implementations = Object.fromEntries(tools.map(t => [t.name, () => assert.fail('unexpected execution')]));
  for (const t of tools) {
    assert(t.outputSchema);
    pinTool(pins, t, toolHash(t));
  }
  await registerDomainTools(stub, catalog, id, implementations);
  assert.deepEqual(captured.map(t => t.name), tools.map(t => t.name));
  const compare = list => compareTools(pins, list, toolHash);
  const observed = compare(captured);
  for (const [i, row] of observed.entries()) {
    if (row.status === 'UNCHANGED') continue;
    assert.equal(row.status, 'DRIFT');
    assert(row.outputSchemaChanged && !row.schemaChanged && !row.proseChanged && !row.annotationsChanged);
    assert(!Object.hasOwn(captured[i], 'outputSchema'));
    totals.flatOutputLoss++;
  }
  totals.nestedBlock += captured.filter(t => t.naturalLanguageProperties !== undefined).length;

  // Synthetic projection only. Does not implement or simulate a browser.
  const restored = captured.map((t, i) => ({ ...t, outputSchema: structuredClone(tools[i].outputSchema) }));
  assert(compare(restored).every(row => row.status === 'UNCHANGED'));
  totals.restoredFlatUnchanged += restored.length;
  if (restored.length) {
    restored[0].outputSchema = { type: 'string', const: 'control' };
    const differences = compare(restored).filter(row => row.status !== 'UNCHANGED');
    assert.equal(differences.length, 1);
    assert(differences[0].outputSchemaChanged);
    totals.oneOutputMutationPerDomain++;
  }
  totals.domains++;
  totals.tools += tools.length;
}
console.log(JSON.stringify(totals, null, 2));
