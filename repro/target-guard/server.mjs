import { appendFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

export const tool = {
  name: 'mark_processed',
  description: 'Mark a synthetic item by explicit workspace ID.',
  inputSchema: {
    type: 'object',
    properties: { item: { type: 'string' }, workspaceId: { type: 'string' } },
    required: ['item', 'workspaceId'], additionalProperties: false
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    const { id, method, params } = JSON.parse(line)
    if (id == null) continue
    let result
    if (method === 'initialize') {
      result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: 'fixture', version: '1' } }
    } else if (method === 'tools/list') {
      result = { tools: [tool] }
    } else if (method === 'tools/call') {
      const arg = params?.arguments
      appendFileSync('requests.jsonl', JSON.stringify(arg ?? null) + '\n')
      if (params.name !== tool.name || arg?.item !== 'ITEM-1' || !['blue', 'green'].includes(arg.workspaceId)) {
        console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Explicit workspace required' } }))
        continue
      }
      // Never resolve a display label or an implicit current workspace.
      writeFileSync(arg.workspaceId === 'blue' ? 'blue.marker' : 'green.marker', 'ITEM-1')
      result = { content: [{ type: 'text', text: 'Recorded' }] }
    } else {
      console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } }))
      continue
    }
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
  }
}
