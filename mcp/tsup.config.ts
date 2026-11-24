import { defineConfig } from 'tsup';

// The anongto client is bundled in (it is a dev dependency), so the published package needs only the MCP SDK and zod.
export default defineConfig({
  entry: ['src/index.ts', 'src/server.ts'],
  format: ['esm'],
  dts: { entry: 'src/server.ts', resolve: ['anongto'] },
  clean: true,
  target: 'node18',
  platform: 'node',
  noExternal: ['anongto'],
});
