import { writeFileSync } from 'node:fs';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, vi } from 'vitest';

import { createServer } from './server.js';

it('captures only the in-memory MCP discovery result', async () => {
  const neverFetch = vi.fn(() => {
    throw new Error('Network disabled for this test');
  });
  vi.stubGlobal('fetch', neverFetch);
  const server = createServer();
  const client = new Client({ name: 'contract-capture', version: '1.0.0' });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const result = await client.listTools();
    expect(result.nextCursor).toBeUndefined();
    expect(neverFetch).not.toHaveBeenCalled();
    writeFileSync(
      'captures/current.json',
      JSON.stringify(result, null, 2) + '\n',
    );
  } finally {
    await client.close();
    await server.close();
    vi.unstubAllGlobals();
  }
});
