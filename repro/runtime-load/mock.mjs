import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

export const tool = {
  name: 'read_item',
  description: 'Read one synthetic item.',
  inputSchema: {
    type: 'object',
    properties: { workspaceId: { type: 'string' }, item: { type: 'integer' } },
    required: ['workspaceId', 'item'],
    additionalProperties: false
  }
}

let accepted = 0
function reply(line) {
  const { id, method, params } = JSON.parse(line)
  if (method === 'notifications/initialized') return
  let result
  if (method === 'initialize') {
    result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} },
      serverInfo: { name: 'load-fixture', version: '1' } }
  } else if (method === 'tools/list') result = { tools: [tool] }
  else if (method === 'tools/call' && params.name === tool.name &&
      params.arguments.workspaceId === 'blue' && params.arguments.item === accepted + 1) {
    // Reject lost, repeated, out-of-order and misdirected calls independently.
    result = { content: [{ type: 'text', text: String(++accepted) }] }
  } else throw Error('Unexpected request')
  return JSON.stringify({ jsonrpc: '2.0', id, result })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv[2] === 'http') {
    const server = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      const line = reply(body)
      res.writeHead(line ? 200 : 202, { 'content-type': 'application/json' })
      res.end(line)
    })
    server.listen(0, '127.0.0.1', () => console.log(server.address().port))
    // The benchmark controller owns this pipe, including on early termination.
    await new Promise(resolve => process.stdin.on('end', resolve).resume())
    server.close()
    server.closeAllConnections()
  } else {
    for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
      const response = reply(line)
      if (response) console.log(response)
    }
  }
  writeFileSync('accepted.txt', String(accepted))
}
