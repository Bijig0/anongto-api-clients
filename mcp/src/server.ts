/**
 * AnonGTO MCP server v0.2.0 — strict table-only /v1 Solver API contract.
 * Compatible with Claude Desktop, Claude Code, Cursor, and any stdio MCP client.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

export const SERVER_NAME = 'anongto';
export const SERVER_VERSION = '0.2.0';
export const DEFAULT_BASE_URL = 'https://api.anongto.com';

const CARD_RE = /^[2-9TJQKA][cdhs]$/;
const Card = z.string().regex(CARD_RE, 'Card must be rank (2-9TJQKA) + suit (cdhs), e.g. "Ah"');
const Seat = z.enum(['UTG', 'UTG1', 'UTG2', 'LJ', 'MP', 'HJ', 'CO', 'BTN', 'SB', 'BB', 'STR']);
const CustomSeat = z.string().regex(/^[A-Za-z0-9+]{1,8}$/);

const PreflopAction = z.object({
  seat: Seat.describe('Acting seat in preflop order (every fold must be listed explicitly).'),
  type: z.enum(['fold', 'check', 'call', 'raise', 'all_in']),
  to_bb: z.number().positive().optional().describe('Required for "raise" (street total in bb); omitted otherwise.'),
});

const PostflopAction = z.object({
  type: z.enum(['fold', 'check', 'call', 'bet', 'raise', 'all_in']),
  to_bb: z.number().positive().optional().describe('Required for "bet" and "raise" (street total in bb); omitted otherwise.'),
});

const Rake = z
  .object({
    pct: z.number().min(0).max(10),
    cap_bb: z.number().min(0).nullable().optional(),
  })
  .nullable()
  .optional();

const Sizing = z
  .union([
    z.literal('auto_simplified'),
    z.literal('auto_mixed'),
    z.object({
      bet: z.array(z.union([z.object({ pct: z.number().positive() }), z.object({ bb: z.number().positive() })])).min(1).max(3),
      raise: z.array(z.object({ pct: z.number().int().positive() })).min(1).max(2).optional(),
    }),
  ])
  .optional();

const normRake = (r?: { pct: number; cap_bb?: number | null } | null) => (r ? { pct: r.pct, cap_bb: r.cap_bb ?? null } : null);
const cleanPreflop = (a: Array<z.infer<typeof PreflopAction>>) => a.map((x) => (x.type === 'raise' ? { seat: x.seat, type: x.type, to_bb: x.to_bb } : { seat: x.seat, type: x.type }));
const cleanPostflop = (a: Array<z.infer<typeof PostflopAction>>) => a.map((x) => (x.type === 'bet' || x.type === 'raise' ? { type: x.type, to_bb: x.to_bb } : { type: x.type }));

export interface CreateServerOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

class ApiError extends Error {
  status: number;
  code: string;
  path?: string;
  constructor(status: number, code: string, message: string, path?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.path = path;
  }
}

const ok = (summary: string, data: Record<string, unknown>): CallToolResult => ({
  content: [
    { type: 'text', text: summary },
    { type: 'text', text: JSON.stringify(data) },
  ],
  structuredContent: data,
});

function fail(e: unknown): CallToolResult {
  if (e instanceof ApiError) {
    const p = e.path ? ` at ${e.path}` : '';
    let msg = `${e.code} (HTTP ${e.status}${p}): ${e.message}`;
    if (e.status === 401 || e.code === 'missing_api_key') {
      msg += '\nSet ANONGTO_API_KEY (an agto_... key from https://anongto.com/api/) in this MCP server environment.';
    }
    return { isError: true, content: [{ type: 'text', text: msg }] };
  }
  return { isError: true, content: [{ type: 'text', text: `error: ${e instanceof Error ? e.message : String(e)}` }] };
}

async function run(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (e) {
    return fail(e);
  }
}

function summarizeSolve(ans: Record<string, unknown>): string {
  const street = String(ans.street ?? 'unknown');
  const board = Array.isArray(ans.board) && ans.board.length ? ` ${ans.board.join(' ')}` : '';
  const toAct = String(ans.to_act ?? 'unknown');
  const pot = ans.pot_bb ?? 0;
  const toCall = ans.to_call_bb ?? 0;
  const lines = [`${street.toUpperCase()}${board} · ${toAct} to act · pot ${pot} bb · to call ${toCall} bb`];
  const actions = (ans.actions as Array<{ label: string; frequency: number; ev_bb?: number | null }>) ?? [];
  for (const a of actions) {
    const ev = typeof a.ev_bb === 'number' ? ` · EV ${Math.round(a.ev_bb * 100) / 100} bb` : '';
    lines.push(`  ${a.label}: ${(a.frequency * 100).toFixed(1)}%${ev}`);
  }
  const hc = ans.hole_cards as { combo?: string; in_range?: boolean; actions?: Array<{ label: string; frequency: number; ev_bb?: number | null }> } | undefined;
  if (hc?.combo) {
    if (hc.in_range === false || !hc.actions?.length) {
      lines.push(`Hero ${hc.combo}: not in range`);
    } else {
      lines.push(
        `Hero ${hc.combo}: ` +
          hc.actions.map((a) => `${a.label} ${(a.frequency * 100).toFixed(1)}%${typeof a.ev_bb === 'number' ? ` (EV ${a.ev_bb} bb)` : ''}`).join(' | '),
      );
    }
  }
  return lines.join('\n');
}

export function createServer(opts: CreateServerOptions = {}): McpServer {
  const baseUrl = (opts.baseUrl ?? process.env.ANONGTO_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const fetchFn = opts.fetchImpl ?? fetch;
  const getKey = () => (opts.apiKey ?? process.env.ANONGTO_API_KEY ?? '').trim();

  async function req(method: 'GET' | 'POST', path: string, body?: unknown, needAuth = true): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': `anongto-mcp/${SERVER_VERSION}` };
    if (needAuth) {
      const k = getKey();
      if (!k) throw new ApiError(401, 'missing_api_key', 'ANONGTO_API_KEY is not set');
      headers.authorization = `Bearer ${k}`;
    }
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers,
      signal: AbortSignal.timeout(30_000),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }
    if (!r.ok) {
      const e = (typeof parsed.error === 'object' && parsed.error !== null ? parsed.error : parsed) as { code?: string; message?: string; path?: string };
      throw new ApiError(r.status, e.code ?? `http_${r.status}`, e.message ?? text.slice(0, 240), e.path);
    }
    return parsed;
  }

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        'AnonGTO strict v1 Solver API MCP. Solves NLH preflop (2-9 seats, antes, straddles, unequal stacks), HU postflop (flop/turn/river), and 3-way flop. ' +
        'All amounts are in big blinds. Never report self-leaf convergence as true exact-game exploitability. Study only.',
    },
  );

  server.registerTool(
    'solve_hand',
    {
      title: 'Solve NLH Hand (Strict Table-Only v1)',
      description: 'Solve a No-Limit Hold\'em decision from the deal using strict table-only notation (every preflop fold listed explicitly).',
      inputSchema: {
        seats: z.number().int().min(2).max(9).default(6),
        stack_bb: z.number().positive().default(100),
        stacks_bb: z.record(Seat, z.number().positive()).optional(),
        rake: Rake,
        ante_bb: z.number().min(0).optional(),
        straddle: z.boolean().optional(),
        preflop: z.array(PreflopAction).max(30).default([]),
        flop: z.object({ cards: z.tuple([Card, Card, Card]), actions: z.array(PostflopAction).max(12).default([]) }).optional(),
        turn: z.object({ card: Card, actions: z.array(PostflopAction).max(12).default([]) }).optional(),
        river: z.object({ card: Card, actions: z.array(PostflopAction).max(12).default([]) }).optional(),
        hole_cards: z.tuple([Card, Card]).optional(),
        include_hand_classes: z.boolean().default(false),
        sizing: Sizing,
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const body: Record<string, unknown> = {
          table: {
            seats: a.seats,
            stack_bb: a.stack_bb,
            rake: normRake(a.rake),
            ...(a.stacks_bb && Object.keys(a.stacks_bb).length ? { stacks_bb: a.stacks_bb } : {}),
            ...(a.ante_bb !== undefined ? { ante_bb: a.ante_bb } : {}),
            ...(a.straddle !== undefined ? { straddle: a.straddle } : {}),
          },
          streets: {
            preflop: cleanPreflop(a.preflop),
            ...(a.flop ? { flop: { cards: a.flop.cards, actions: cleanPostflop(a.flop.actions) } } : {}),
            ...(a.turn ? { turn: { card: a.turn.card, actions: cleanPostflop(a.turn.actions) } } : {}),
            ...(a.river ? { river: { card: a.river.card, actions: cleanPostflop(a.river.actions) } } : {}),
          },
          include: {
            hand_classes: a.include_hand_classes,
            ...(a.hole_cards ? { hole_cards: a.hole_cards } : {}),
          },
          ...(a.sizing ? { sizing: a.sizing } : {}),
        };
        const ans = await req('POST', '/v1/solve', body);
        return ok(summarizeSolve(ans), ans);
      }),
  );

  server.registerTool(
    'solve_ranges',
    {
      title: 'Solve Postflop Spot (Custom Ranges, 2-3 Players)',
      description: 'Solve a postflop spot (flop, turn, river) with explicit custom ranges for 2 or 3 players.',
      inputSchema: {
        board: z.array(Card).min(3).max(5),
        pot_bb: z.number().positive(),
        players: z
          .array(z.object({ seat: CustomSeat, stack_bb: z.number().positive(), range_text: z.string().min(1) }))
          .min(2)
          .max(3),
        actions: z.array(PostflopAction).max(12).default([]),
        sizing: Sizing,
        rake: Rake,
        hole_cards: z.tuple([Card, Card]).optional(),
        include_hand_classes: z.boolean().default(false),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const body: Record<string, unknown> = {
          board: a.board,
          pot_bb: a.pot_bb,
          players: a.players.map((p) => ({ seat: p.seat, stack_bb: p.stack_bb, range: { text: p.range_text } })),
          actions: cleanPostflop(a.actions),
          include: {
            hand_classes: a.include_hand_classes,
            ...(a.hole_cards ? { hole_cards: a.hole_cards } : {}),
          },
          ...(a.sizing ? { sizing: a.sizing } : {}),
          ...(a.rake !== undefined ? { rake: normRake(a.rake) } : {}),
        };
        const ans = await req('POST', '/v1/solve', body);
        return ok(summarizeSolve(ans), ans);
      }),
  );

  server.registerTool(
    'get_solve_trace',
    {
      title: 'Get Solve Trace (Free, 24h TTL)',
      description: 'Retrieve the full decision trace for a previous solve_id.',
      inputSchema: { solve_id: z.string().min(3) },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    (a) => run(async () => ok(`Trace for ${a.solve_id.trim()}`, await req('GET', `/v1/solves/${encodeURIComponent(a.solve_id.trim())}/trace`))),
  );

  server.registerTool(
    'inspect_node',
    {
      title: 'Inspect Trace Node (Free, 24h TTL)',
      description: 'Retrieve hand_classes and player_ranges at one trace node index.',
      inputSchema: { solve_id: z.string().min(3), node_index: z.number().int().min(0) },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    (a) =>
      run(async () =>
        ok(`Node #${a.node_index} of ${a.solve_id.trim()}`, await req('GET', `/v1/solves/${encodeURIComponent(a.solve_id.trim())}/nodes/${a.node_index}`)),
      ),
  );

  server.registerTool(
    'warm_spot',
    {
      title: 'Pre-Warm Solve Cache (Free)',
      description: 'Pre-warm a /v1/solve payload in background cache (0 quota).',
      inputSchema: { payload: z.record(z.string(), z.unknown()) },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    (a) => run(async () => ok('Pre-warm queued.', await req('POST', '/v1/warm', a.payload))),
  );

  server.registerTool(
    'get_account',
    {
      title: 'Show API Key Plan & Usage',
      description: 'Show tier, daily/minute limits, and usage (redacts webhook_secret). Uses no quota.',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    () =>
      run(async () => {
        const acct = await req('GET', '/v1/account');
        const { webhook_secret: _ws, ...safe } = acct;
        return ok('Account plan & usage retrieved.', safe);
      }),
  );

  server.registerTool(
    'get_demo_spot',
    {
      title: 'Get Demo Spot or Preset List (Free, No Key Required)',
      description: 'Fetch cached example spots from /v1/demo. Omit preset to list available presets.',
      inputSchema: { preset: z.string().optional() },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const qs = a.preset ? `?preset=${encodeURIComponent(a.preset.trim())}` : '';
        const ans = await req('GET', `/v1/demo${qs}`, undefined, false);
        if (Array.isArray(ans.presets)) {
          const list = (ans.presets as Array<{ id?: string; title?: string }>).map((p) => `- ${p.id}: ${p.title}`).join('\n');
          return ok(`Available demo presets:\n${list}`, ans);
        }
        return ok(summarizeSolve(ans), ans);
      }),
  );

  server.registerTool(
    'get_status',
    {
      title: 'Get Solver API Status (No Key Required)',
      description: 'Check operational status of api.anongto.com.',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    () => run(async () => ok('API status retrieved.', await req('GET', '/v1/status', undefined, false))),
  );

  return server;
}
