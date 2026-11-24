// Live smoke test: spawns dist/index.js over stdio, as Claude would, and calls the tools against ANONGTO_BASE_URL.
// ANONGTO_BASE_URL=http://127.0.0.1:28001 ANONGTO_API_KEY=agto_... node scripts/smoke-live.mjs
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
  env: { ...process.env },
  stderr: 'pipe',
});
const client = new Client({ name: 'smoke', version: '0' });
await client.connect(transport);
const results = [];
async function call(label, args, expect) {
  const name = label.split(' ')[0];
  const t = performance.now();
  try {
    const r = await client.callTool({ name, arguments: args });
    const text = r.content.map((c) => c.text);
    const ok = expect(r, text);
    results.push([label, ok]);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label} (${Math.round(performance.now() - t)} ms)\n    ${text[0].replace(/\n/g, '\n    ')}`);
    return { r, text };
  } catch (e) {
    results.push([label, false]);
    console.log(`FAIL  ${label}: ${e.message}`);
    return {};
  }
}
const tools = (await client.listTools()).tools.map((t) => t.name);
results.push(['listTools', tools.length === 7]);
console.log(`${tools.length === 7 ? 'PASS' : 'FAIL'}  listTools: ${tools.join(', ')}`);
const SPOT = { board: 'Jh9s4d', pot_bb: 5.5, stack_bb: 97.5, oop_range: '22-99, A2s-A9s, K9s+', ip_range: '22+, A2s+, K2s+, ATo+', bet_sizes: ['33%', '75%'] };
await call('solve_spot', { ...SPOT, line: ['check'], focus_hands: ['AKs', '77'] }, (r, t) => !r.isError && t[0].includes('to act') && t[0].includes('AKs'));
await call('get_account', {}, (r, t) => !r.isError && t[0].includes('today:') && !t.join('').includes('whsec'));
const BODY = { board: SPOT.board, pot_bb: 5.5, stack_bb: 97.5, ranges: { oop: SPOT.oop_range, ip: SPOT.ip_range }, bet_sizes: SPOT.bet_sizes, detail: 'summary' };
const { text } = await call('create_batch', { requests: [BODY, { board: 'As7c2d', pot_bb: 5.5, stack_bb: 97.5, ranges: { oop: '22+', ip: '22+' }, detail: 'summary' }] }, (r, t) => !r.isError && t[0].includes('queued'));
const id = text ? JSON.parse(text[1]).id : 'bat_00000000000000000000';
let status = '';
for (let i = 0; i < 60 && status !== 'completed'; i++) {
  await new Promise((res) => setTimeout(res, 500));
  const r = await client.callTool({ name: 'get_batch', arguments: { id } });
  status = JSON.parse(r.content[1]?.text ?? '{}').status;
}
await call('get_batch', { id }, (r, t) => !r.isError && t[0].includes('completed'));
await call('get_batch_results', { id }, (r, t) => !r.isError && t[0].includes('#0 done') && t[0].includes('#1 done'));
await call('solve_spot (bad range -> tool error)', { ...SPOT, oop_range: 'AX' }, (r, t) => r.isError === true && t[0].startsWith('invalid_range'));
await call('solve_chart_spot (expected to fail locally: no chart data)', { preflop: ['BTN raise 2.5', 'BB call'], board: 'Jh9s4d' }, (r) => r.isError === true);
await call('list_charts (locally the chart list is not built: either answer is fine)', {}, () => true);
await client.close();
const ok = results.filter((r) => r[1]).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
