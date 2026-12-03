import { readJsonFile } from '../../product/src/jsonfile.js';
import { toolHash } from '../../product/src/hash.js';
import { pinTool, compareToolSnapshot } from '../../product/src/pins.js';
import { compareExamples } from '../../product/src/impact.js';

function snapshot(file) {
  const document = readJsonFile(file);
  const result = document?.jsonrpc === '2.0' ? document.result : document;
  if (!Array.isArray(result?.tools) || result.nextCursor != null) {
    throw new Error('Provide one complete tools/list result per file (collect every page).');
  }
  const names = new Set();
  for (const tool of result.tools) {
    if (typeof tool?.name !== 'string' || !tool.name || names.has(tool.name)) {
      throw new Error('Every descriptor needs a unique, nonempty tool name.');
    }
    names.add(tool.name);
  }
  return result;
}

try {
  const paths = process.argv.slice(2);
  if (paths.length < 2 || paths.length > 3) {
    throw new Error('Usage: node compare.mjs reviewed.json candidate.json [examples.json]');
  }
  const before = snapshot(paths[0]);
  const after = snapshot(paths[1]);
  const pins = { tools: Object.create(null) };
  for (const tool of before.tools) pinTool(pins, tool, toolHash(tool));
  const results = compareToolSnapshot(pins, after.tools, toolHash);
  const report = {
    reviewedTools: before.tools.length,
    candidateTools: after.tools.length,
    changes: results.filter(item => item.status !== 'UNCHANGED' || item.previousPublicName),
    examples: paths[2] ? compareExamples(before, after, readJsonFile(paths[2])) : [],
  };
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
