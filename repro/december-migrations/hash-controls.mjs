import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const {toolHash} = await import(pathToFileURL(resolve(process.argv[2])));
for (const name of ['order-control', 'field-controls']) {
  const cases = JSON.parse(fs.readFileSync(new URL(name + '.json', import.meta.url)));
  console.log(name, cases.map(toolHash));
}
