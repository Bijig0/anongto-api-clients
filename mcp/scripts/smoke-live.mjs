import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const dir = dirname(fileURLToPath(import.meta.url));
const entry = join(dir, '..', 'dist', 'index.js');

const transport = new StdioClientTransport({ command: process.execPath, args: [entry] });
const client = new Client({ name: 'smoke-live', version: '0.2.0' });
await client.connect(transport);

const { tools } = await client.listTools();
if (tools.length !== 8) throw new Error(`Expected 8 tools, got ${tools.length}: ${tools.map((t) => t.name).join(', ')}`);

const status = await client.callTool({ name: 'get_status', arguments: {} });
if (status.isError) throw new Error(`get_status failed: ${JSON.stringify(status)}`);

const demo = await client.callTool({ name: 'get_demo_spot', arguments: {} });
if (demo.isError) throw new Error(`get_demo_spot failed: ${JSON.stringify(demo)}`);

console.log(`smoke-live OK: ${tools.length} tools verified against live api.anongto.com`);
await client.close();
