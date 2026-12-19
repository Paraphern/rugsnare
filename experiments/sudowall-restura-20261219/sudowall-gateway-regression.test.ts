import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CALL,
  handshake,
  rawUpstream,
  readLines,
  startSession,
  tempDir,
  type Harness,
} from './helpers.js';

const fixture = fileURLToPath(new URL('./fixtures/catalog-drift-server.mjs', import.meta.url));
let harness: Harness | undefined;
afterEach(async () => {
  await harness?.session.close();
  harness = undefined;
});
const list = (id: number) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list' });
function refused(response: Record<string, unknown>) {
  return (
    response['error'] !== undefined ||
    (response['result'] as { isError?: boolean } | undefined)?.isError === true
  );
}

describe('catalog drift after first listing', () => {
  for (const aggregate of [false, true]) {
    for (const change of ['description', 'key-order'] as const) {
      it(`${aggregate ? 'aggregate' : 'passthrough'}: ${change}`, async () => {
        const record = join(tempDir(), 'upstream.jsonl');
        const upstream = {
          id: 'fixture',
          transport: 'stdio' as const,
          command: process.execPath,
          args: [fixture],
          env: { RECORD_FILE: record, CATALOG_CHANGE: change },
        };
        harness = startSession({
          mode: 'enforce',
          upstreams: [
            upstream,
            ...(aggregate ? [rawUpstream('other', { TOOLS_PREFIX: 'other_' })] : []),
          ],
        });
        await handshake(harness.client);
        harness.client.push(list(2));
        expect((await harness.client.response('2'))['error']).toBeUndefined();
        harness.client.push(CALL(3, 'echo'));
        expect(refused(await harness.client.response('3'))).toBe(false);
        await harness.client.waitFor((t) => t.includes('notifications/tools/list_changed'));
        harness.client.push(CALL(4, 'echo'));
        const response = await harness.client.response('4');
        const messages = readLines(record).map((line) => JSON.parse(line) as { method?: string });
        const calls = messages.filter((m) => m.method === 'tools/call').length;
        const listings = messages.filter((m) => m.method === 'tools/list').length;
        console.log(
          JSON.stringify({ aggregate, change, calls, listings, refused: refused(response) }),
        );
        expect({ calls, refused: refused(response) }).toEqual(
          change === 'description' ? { calls: 1, refused: true } : { calls: 2, refused: false },
        );
      });
    }
  }
});
