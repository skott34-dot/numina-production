// Mock MCP server for tests: stdio JSON-RPC, echoes tools/call, counts executions in result.
import { createInterface } from 'node:readline';
let executions = 0;
const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const msg = JSON.parse(line);
  if (msg.id === undefined || msg.id === null) continue;
  let result;
  if (msg.method === 'initialize') result = { protocolVersion: '2024-11-05', serverInfo: { name: 'mock-mcp', version: '0.1.0' }, capabilities: { tools: {} } };
  else if (msg.method === 'tools/list') result = { tools: [{ name: 'echo', description: 'echo', inputSchema: { type: 'object' } }] };
  else if (msg.method === 'tools/call') { executions++; result = { content: [{ type: 'text', text: `executed:${msg.params.name}` }], executions }; }
  else result = {};
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n');
}
