import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AnonGTO } from 'anongto';
import { describe, expect, it, vi } from 'vitest';
import { createServer } from '../src/server.js';

const ANSWER = {
  id: 'slv_1', street: 'flop', board: 'Jh9s4d', to_act: 'oop', pot_bb: 5.5, to_call_bb: 0, ev_bb: 1.32,
  actions: [{ action: 'check', frequency: 0.6, ev_bb: 1.2 }, { action: 'bet 1.82', frequency: 0.4, ev_bb: 1.5 }],
  hands: {
    AKs: { combos: 4, weight: 1, ev_bb: 3.1, strategy: { check: 0.25, 'bet 1.82': 0.75 } },
    '77': { combos: 6, weight: 1, ev_bb: 1.1, strategy: { check: 1, 'bet 1.82': 0 } },
  },
  accuracy_pct_pot: 0.41,
  stopped_by: 'accuracy',
  timing: { server_ms: 158, solve_ms: 140 },
};
const BATCH = {
  id: 'bat_0123456789abcdef0123', object: 'batch', status: 'completed', total: 2, done: 1, failed: 1, pending: 0,
  created_at: '2026-11-24T00:00:00.000Z', started_at: null, finished_at: null, webhook_url: null, webhook_status: null, metadata: null,
};
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

async function connect(route: (url: URL, init: RequestInit) => Response) {
  const calls: Array<{ url: URL; body: any }> = [];
  const fetch = vi.fn(async (u: string, init: RequestInit) => {
    const url = new URL(u);
    calls.push({ url, body: init.body ? JSON.parse(init.body as string) : undefined });
    return route(url, init);
  });
  const api = new AnonGTO({ apiKey: 'agto_test', baseURL: 'https://api.test', fetch, maxRetries: 0 });
  const server = createServer({ client: api });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, calls };
}
const texts = (r: any) => (r.content as Array<{ type: string; text: string }>).map((c) => c.text);

describe('anongto-mcp', () => {
  it('lists the seven tools with descriptions', async () => {
    const { client } = await connect(() => json(200, {}));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['create_batch', 'get_account', 'get_batch', 'get_batch_results', 'list_charts', 'solve_chart_spot', 'solve_spot'].sort(),
    );
    for (const t of tools) expect(t.description!.length).toBeGreaterThan(80);
    const solve = tools.find((t) => t.name === 'solve_spot')!;
    expect(solve.inputSchema.required).toEqual(expect.arrayContaining(['board', 'pot_bb', 'stack_bb', 'oop_range', 'ip_range']));
  });

  it('solve_spot maps arguments to a custom-range body and summarises', async () => {
    const { client, calls } = await connect(() => json(200, ANSWER, { 'x-quota-limit': '2000', 'x-quota-remaining': '1990' }));
    const r = await client.callTool({
      name: 'solve_spot',
      arguments: { board: 'Jh9s4d', pot_bb: 5.5, stack_bb: 97.5, oop_range: '22-99, AKs', ip_range: '22+', bet_sizes: ['33%', 9], line: ['check'], rake: { pct: 5, cap_bb: 4 } },
    });
    expect(r.isError).toBeFalsy();
    expect(calls[0]!.url.pathname).toBe('/v1/solve');
    expect(calls[0]!.body).toEqual({
      board: 'Jh9s4d', pot_bb: 5.5, stack_bb: 97.5, ranges: { oop: '22-99, AKs', ip: '22+' }, detail: 'summary',
      bet_sizes: ['33%', 9], line: ['check'], rake: { pct: 5, cap_bb: 4 },
    });
    const [summary, data] = texts(r);
    expect(summary).toContain('flop Jh9s4d · oop to act · pot 5.5 bb');
    expect(summary).toMatch(/check\s+60\.0%\s+EV 1\.2/);
    expect(summary).toContain('quota 1990 of 2000 left today');
    expect(JSON.parse(data!).id).toBe('slv_1');
  });

  it('focus_hands asks for classes and keeps only those hands', async () => {
    const { client, calls } = await connect(() => json(200, ANSWER));
    const r = await client.callTool({
      name: 'solve_spot',
      arguments: { board: 'Jh9s4d', pot_bb: 5.5, stack_bb: 97.5, oop_range: '22+', ip_range: '22+', focus_hands: ['AKs', 'QQ'] },
    });
    expect(calls[0]!.body.detail).toBe('classes');
    const [summary, data] = texts(r);
    expect(summary).toContain('AKs: weight 1, EV 3.1 bb · bet 1.82 75.0%, check 25.0%');
    expect(summary).toContain('QQ: not in the range here');
    expect(Object.keys(JSON.parse(data!).hands)).toEqual(['AKs']);
  });

  it('solve_chart_spot defaults the chart and passes the streets', async () => {
    const { client, calls } = await connect(() =>
      json(200, { ...ANSWER, mode: 'chart', chart: '6m-nl500-o2_5-d100', preflop: ['UTG fold', 'BTN raise 2.5', 'BB call'], source: 'flop_db', to_act: 'BB', hands: undefined }),
    );
    const r = await client.callTool({ name: 'solve_chart_spot', arguments: { preflop: ['BTN raise 2.5', 'BB call'], board: 'Jh9s4d', flop: ['check'] } });
    expect(calls[0]!.body).toEqual({ chart: '6m-nl500-o2_5-d100', preflop: ['BTN raise 2.5', 'BB call'], detail: 'summary', board: 'Jh9s4d', flop: ['check'] });
    expect(texts(r)[0]).toContain('chart 6m-nl500-o2_5-d100 · preflop: UTG fold, BTN raise 2.5, BB call');
  });

  it('returns API errors as tool errors', async () => {
    const { client } = await connect(() => json(422, { error: { code: 'flop_not_stored', message: 'no stored flops for this line' } }));
    const r = await client.callTool({ name: 'solve_chart_spot', arguments: { preflop: ['UTG raise 2.5', 'BB call'], board: 'Jh9s4d' } });
    expect(r.isError).toBe(true);
    expect(texts(r)[0]).toBe('flop_not_stored (HTTP 422): no stored flops for this line');
  });

  it('explains quota_exceeded', async () => {
    const { client } = await connect(() => json(429, { error: { code: 'quota_exceeded', message: 'daily quota of 100 solves used' } }));
    const r = await client.callTool({ name: 'solve_spot', arguments: { board: 'Jh9s4d', pot_bb: 5.5, stack_bb: 97.5, oop_range: '22+', ip_range: '22+' } });
    expect(r.isError).toBe(true);
    expect(texts(r)[0]).toMatch(/resets at 00:00 UTC/);
  });

  it('get_account hides the webhook secret', async () => {
    const { client } = await connect(() =>
      json(200, {
        key: { name: 'k', prefix: 'agto_abcd', tier: 'builder', tier_label: 'Builder', source: 'stripe', email: null, created_at: 't', expires_at: null },
        limits: { per_day: 2000, per_min: 30, concurrency: 2, batch_max_items: 500, webhooks: true, total_cap: null },
        usage: { today: { used: 3, limit: 2000, resets_at: 'tomorrow' }, days: [] },
        billing: { managed: true },
        webhook_secret: 'whsec_supersecret',
      }),
    );
    const r = await client.callTool({ name: 'get_account', arguments: {} });
    const all = texts(r).join('\n');
    expect(all).toContain('Builder tier');
    expect(all).toContain('today: 3 of 2000 used');
    expect(all).not.toContain('whsec_supersecret');
  });

  it('create_batch, get_batch, get_batch_results', async () => {
    const { client, calls } = await connect((url) => {
      if (url.pathname === '/v1/batches') return json(202, { ...BATCH, status: 'queued', done: 0, failed: 0, pending: 2 });
      if (url.pathname.endsWith('/results'))
        return json(200, {
          batch: BATCH,
          results: [
            { index: 0, status: 'done', http_status: 200, response: ANSWER },
            { index: 1, status: 'failed', http_status: 400, error: { code: 'invalid_range', message: 'ranges.oop: "AX"' } },
          ],
          next_offset: null,
        });
      return json(200, BATCH);
    });
    const c = await client.callTool({ name: 'create_batch', arguments: { requests: [{ board: 'Jh9s4d' }, { board: 'As7c2d' }], metadata: { s: 1 } } });
    expect(texts(c)[0]).toContain('batch bat_0123456789abcdef0123 · queued');
    expect(calls[0]!.body).toEqual({ requests: [{ board: 'Jh9s4d' }, { board: 'As7c2d' }], metadata: { s: 1 } });
    const g = await client.callTool({ name: 'get_batch', arguments: { id: BATCH.id } });
    expect(texts(g)[0]).toContain('completed · 1 done, 1 failed, 0 pending of 2');
    const res = await client.callTool({ name: 'get_batch_results', arguments: { id: BATCH.id } });
    const s = texts(res)[0]!;
    expect(s).toContain('#0 done: flop Jh9s4d, oop to act, EV 1.32 · check 60.0%, bet 1.82 40.0%');
    expect(s).toContain('#1 failed (400) invalid_range: ranges.oop: "AX"');
    expect(calls.at(-1)!.url.search).toBe('?offset=0&limit=50');
  });

  it('list_charts summarises', async () => {
    const { client } = await connect(() =>
      json(200, { charts: [{ id: '6m-nl500-o2_5-d100', table: '6-max', depth_bb: 100, rake: 'NL500', open: '2.5x', seats: ['UTG', 'BB'], flop_lines: ['BTN raise 2.5, BB call'] }] }),
    );
    const r = await client.callTool({ name: 'list_charts', arguments: {} });
    expect(texts(r)[0]).toBe('6m-nl500-o2_5-d100: 6-max, 100 bb, NL500 rake, 2.5x opens · seats UTG BB · 1 preflop lines with stored flops');
  });
});
