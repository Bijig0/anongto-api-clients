#!/usr/bin/env node
/** anongto-mcp: the AnonGTO strict v1 Solver API as an MCP server on stdio. Reads ANONGTO_API_KEY and ANONGTO_BASE_URL. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, SERVER_VERSION } from './server.js';

const arg = process.argv[2];
if (arg === '--version' || arg === '-v') {
  console.log(SERVER_VERSION);
  process.exit(0);
}
if (arg === '--help' || arg === '-h') {
  console.log(
    'anongto-mcp: an MCP server (stdio) for the AnonGTO strict v1 Solver API.\n' +
      'Environment: ANONGTO_API_KEY (agto_... key, required for solves), ANONGTO_BASE_URL (default https://api.anongto.com).',
  );
  process.exit(0);
}
if (!process.env.ANONGTO_API_KEY) {
  console.error('[anongto-mcp] ANONGTO_API_KEY is not set: only get_demo_spot and get_status will work.');
}

const server = createServer();
await server.connect(new StdioServerTransport());
console.error(`[anongto-mcp] v${SERVER_VERSION} ready on stdio`);
