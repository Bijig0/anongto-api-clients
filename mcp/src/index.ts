#!/usr/bin/env node
/** anongto-mcp: the AnonGTO Solver API as an MCP server on stdio. Reads ANONGTO_API_KEY (and ANONGTO_BASE_URL). */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, SERVER_VERSION } from './server.js';

const arg = process.argv[2];
if (arg === '--version' || arg === '-v') {
  console.log(SERVER_VERSION);
  process.exit(0);
}
if (arg === '--help' || arg === '-h') {
  console.log('anongto-mcp: an MCP server (stdio) for the AnonGTO Solver API.\nEnvironment: ANONGTO_API_KEY (required for solves), ANONGTO_BASE_URL (optional).');
  process.exit(0);
}
if (!process.env.ANONGTO_API_KEY) console.error('[anongto-mcp] ANONGTO_API_KEY is not set: only list_charts will work.');

const server = createServer();
await server.connect(new StdioServerTransport());
console.error('[anongto-mcp] ready on stdio');
