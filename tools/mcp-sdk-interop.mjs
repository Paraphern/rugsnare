// Test-only interop check. Run from an isolated installation of the pinned SDK.
// No dependency is shipped in the RugSnare npm package.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const root = process.env.RUGSNARE_REPO_ROOT;
assert.ok(root, 'RUGSNARE_REPO_ROOT required');
const serverPath = path.join(root, 'product', 'src', 'mcp-server.js');
const { default: worker } = await import(pathToFileURL(path.join(root, 'product', 'worker', 'src', 'index.js')).href);
const version = '2026-07-28';

async function exercise(transport, era) {
  const client = new Client({ name: 'rugsnare-sdk-interop', version: '1' }, {
    versionNegotiation: { mode: era === 'modern' ? { pin: version } : 'legacy' },
  });
  try {
    await client.connect(transport);
    assert.equal(client.getProtocolEra(), era);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), ['drift_feed_status', 'pins_report']);
    const call = await client.callTool({ name: 'pins_report', arguments: {} });
    assert.ok(Array.isArray(call.content));
    assert.ok(call.content.length);
    assert.notEqual(call.isError, true);
    console.log(era + ' official SDK: tools/list + pins_report passed');
    return tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  } finally { await client.close(); }
}

const makeStdio = () => new StdioClientTransport({ command: process.execPath, args: [serverPath] });
const legacy = await exercise(makeStdio(), 'legacy');
const modern = await exercise(makeStdio(), 'modern');
assert.deepEqual(modern, legacy, 'published tool contract must not change by protocol era');

const httpServer = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = new Request('http://127.0.0.1' + req.url, {
      method: req.method,
      headers: req.headers,
      ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}),
    });
    const reply = await worker.fetch(request, {});
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    res.end(Buffer.from(await reply.arrayBuffer()));
  } catch (error) {
    res.writeHead(500);
    res.end(String(error));
  }
});
await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
try {
  const url = new URL('http://127.0.0.1:' + httpServer.address().port + '/mcp');
  const hosted = await exercise(new StreamableHTTPClientTransport(url), 'modern');
  assert.deepEqual(hosted, modern, 'stdio and hosted contracts must match');
} finally { await new Promise(resolve => httpServer.close(resolve)); }
