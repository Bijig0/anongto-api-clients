import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createServer } from '../src/server.js';

describe('anongto-mcp v0.2.0 (strict v1 contract)', () => {
  it('registers strict v1 tools and sends table-only /v1/solve payload', async () => {
    let sentBody: Record<string, unknown> | null = null;
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/solve')) {
        sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: 'slv_abc',
            street: 'flop',
            board: ['Qs', '9s', '4d'],
            to_act: 'BTN',
            pot_bb: 5.5,
            to_call_bb: 0,
            actions: [{ label: 'Bet 1.8 bb', type: 'bet', to_bb: 1.8, frequency: 0.65, ev_bb: 3.1 }],
            hole_cards: {
              cards: ['Ah', 'Kh'],
              combo: 'AhKh',
              class: 'AKs',
              seat: 'BTN',
              granularity: 'combo',
              in_range: true,
              weight: 1,
              ev_bb: 3.4,
              actions: [{ label: 'Bet 1.8 bb', type: 'bet', to_bb: 1.8, frequency: 0.75, ev_bb: 3.5 }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/account')) {
        return new Response(JSON.stringify({ key: { tier: 'pro' }, webhook_secret: 'whsec_secret' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const server = createServer({ apiKey: 'agto_test_12345', baseUrl: 'https://api.anongto.com', fetchImpl: mockFetch });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const list = await client.listTools();
    const names = list.tools.map((t) => t.name);
    expect(names).toContain('solve_hand');
    expect(names).toContain('solve_ranges');
    expect(names).toContain('get_solve_trace');
    expect(names).toContain('inspect_node');
    expect(names).not.toContain('list_charts');

    const res = await client.callTool({
      name: 'solve_hand',
      arguments: {
        seats: 6,
        stack_bb: 100,
        preflop: [
          { seat: 'UTG', type: 'fold' },
          { seat: 'HJ', type: 'fold' },
          { seat: 'CO', type: 'fold' },
          { seat: 'BTN', type: 'raise', to_bb: 2.5 },
          { seat: 'SB', type: 'fold' },
          { seat: 'BB', type: 'call' },
        ],
        flop: { cards: ['Qs', '9s', '4d'], actions: [{ type: 'check' }] },
        hole_cards: ['Ah', 'Kh'],
      },
    });
    expect(res.isError).toBeFalsy();
    expect(sentBody).not.toBeNull();
    const sent = sentBody as unknown as Record<string, unknown>;
    expect(sent.chart).toBeUndefined();
    expect(sent.mode).toBeUndefined();
    expect(sent.detail).toBeUndefined();

    const acct = await client.callTool({ name: 'get_account', arguments: {} });
    expect(JSON.stringify(acct)).not.toContain('whsec_secret');
  });
});
