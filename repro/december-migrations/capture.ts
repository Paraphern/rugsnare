import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
const server = new McpServer({name:'fixture',version:'1'});
for (const name of ['create-contact','delete-contact','get-contact','list-address-books','list-contacts','update-contact']) {
 const mod = await import('./src/tools/'+name+'.ts');
 const register = Object.entries(mod).find(([key])=>key.startsWith('register'))![1] as Function;
 await register({fetchAddressBooks:async()=>[]},server);
}
const [a,b]=InMemoryTransport.createLinkedPair();const client=new Client({name:'reader',version:'1'});
await server.connect(a);await client.connect(b);console.log(JSON.stringify(await client.listTools()));await client.close();await server.close();
