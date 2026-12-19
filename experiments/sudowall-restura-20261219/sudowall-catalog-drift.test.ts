// Proposed upstream regression test (not executed against SudoWall in this environment).
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CALL, handshake, readLines, startSession, tempDir, type Harness } from './helpers.js';

const fixture = fileURLToPath(new URL('./fixtures/catalog-drift-server.mjs', import.meta.url));
let harness: Harness | undefined;
afterEach(async () => { await harness?.session.close(); harness = undefined; });

describe('catalog drift after first listing', () => {
  for (const change of ['description','key-order'] as const) {
    it(`does not silently forward a changed descriptor: ${change}`, async () => {
      const record = join(tempDir(), 'upstream.jsonl');
      harness = startSession({mode:'enforce',upstreams:[{
        id:'fixture',transport:'stdio',command:process.execPath,args:[fixture],
        env:{RECORD_FILE:record,CATALOG_CHANGE:change},
      }]});
      await handshake(harness.client);
      harness.client.push('{"jsonrpc":"2.0","id":2,"method":"tools/list"}');
      const listed=await harness.client.response('2');
      expect(listed['error']).toBeUndefined();
      harness.client.push(CALL(3,'echo'));
      expect((await harness.client.response('3'))['error']).toBeUndefined();
      await harness.client.waitFor(t => t.includes('notifications/tools/list_changed'));
      // Deliberately do not refetch from the client: the gateway must not depend
      // on client rediscovery to enforce an observed invalidation.
      harness.client.push(CALL(4,'echo'));
      const response=await harness.client.response('4');
      const forwarded=readLines(record).map(line=>JSON.parse(line) as {method?:string})
        .filter(m=>m.method==='tools/call');
      if(change==='description') {
        expect(response['error']).toBeDefined();
        expect(forwarded).toHaveLength(1);
      } else {
        expect(response['error']).toBeUndefined();
        expect(forwarded).toHaveLength(2);
      }
    });
  }
});
