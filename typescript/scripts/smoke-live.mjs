// Live smoke test of the built package: ANONGTO_BASE_URL=http://127.0.0.1:28001 ANONGTO_API_KEY=agto_... node scripts/smoke-live.mjs
import { createRequire } from 'node:module';
import { AnonGTO, InvalidRequestError, AnonGTOError, signWebhook, verifyWebhook } from '../dist/index.js';

const require = createRequire(import.meta.url);
const cjs = require('../dist/index.cjs');
const SPOT = { board: 'Jh9s4d', pot_bb: 5.5, stack_bb: 97.5, ranges: { oop: '22-99, A2s-A9s, K9s+', ip: '22+, A2s+, K2s+, ATo+' }, bet_sizes: ['33%', '75%'] };
const c = new AnonGTO();
const results = [];
async function check(name, fn) {
  const t = performance.now();
  try { results.push([name, true, String(await fn())]); } catch (e) { results.push([name, false, `${e?.name}: ${e?.message}`]); }
  const [, ok, d] = results.at(-1);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} (${Math.round(performance.now() - t)} ms)  ${d.slice(0, 140)}`);
}
console.log('base', c.baseURL);
await check('solve custom (ESM)', async () => {
  const a = await c.solve({ ...SPOT, detail: 'summary' });
  if (a.street !== 'flop' || !a.actions.length || !c.lastQuota?.limit) throw new Error(JSON.stringify(a));
  return `${a.to_act} ${a.actions.map((x) => `${x.action} ${x.frequency}`).join(', ')} quota=${c.lastQuota.remaining}/${c.lastQuota.limit}`;
});
await check('solve custom (CJS build)', async () => {
  const a = await new cjs.AnonGTO().solve({ ...SPOT, line: ['check'], detail: 'classes' });
  if (!a.hands) throw new Error('no hands');
  return `${a.to_act} ${Object.keys(a.hands).length} hand classes`;
});
await check('invalid range -> InvalidRequestError', async () => {
  const e = await c.solve({ ...SPOT, ranges: { oop: 'AX', ip: '22+' } }).then(() => null, (x) => x);
  if (!(e instanceof InvalidRequestError)) throw e ?? new Error('no error');
  return `${e.status} ${e.code}`;
});
await check('account', async () => {
  const a = await c.account();
  return `tier=${a.key.tier} used=${a.usage.today.used}/${a.limits.per_day} batch_max=${a.limits.batch_max_items}`;
});
await check('2-item batch: create, wait, results', async () => {
  const b = await c.batches.create({ requests: [{ ...SPOT, detail: 'summary' }, { ...SPOT, board: 'As7c2d', line: ['check'], detail: 'summary' }], metadata: { smoke: 'ts' } });
  const done = await c.batches.wait(b.id, { poll: 0.5, timeout: 60 });
  const items = [];
  for await (const r of c.batches.results(b.id, { pageSize: 1 })) items.push(r);
  if (done.status !== 'completed' || items.length !== 2 || !items.every((r) => r.status === 'done')) throw new Error(JSON.stringify({ done, items }));
  if (!(await c.batches.list()).some((x) => x.id === b.id)) throw new Error('not listed');
  return `${b.id} ${done.status} done=${done.done} failed=${done.failed}`;
});
await check('status (no key)', async () => {
  const s = await new AnonGTO({ apiKey: null }).status();
  return `${s.status}`;
});
await check('webhook sign/verify with the account secret (Web Crypto)', async () => {
  const { webhook_secret } = await c.account();
  const body = JSON.stringify({ type: 'batch.completed', created_at: new Date().toISOString(), data: { batch: { id: 'bat_x' } } });
  const ev = await verifyWebhook(body, await signWebhook(body, webhook_secret), webhook_secret);
  return ev.type;
});
await check('chart mode (no chart data locally)', async () => {
  try { await c.solve({ chart: '6m-nl500-o2_5-d100', preflop: [] }); return 'answered'; }
  catch (e) { if (e instanceof AnonGTOError) return `failed as expected locally: ${e.status} ${e.code}`; throw e; }
});
const ok = results.filter((r) => r[1]).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
