/**
 * The AnonGTO MCP server: the Solver API's tools for Claude and other MCP clients. createServer() builds it around an
 * AnonGTO client (tests pass one with a mocked fetch); index.ts connects it to stdio.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { AnonGTO, AnonGTOError, RateLimitError, type CustomSolveRequest, type SolveRequest, type SolveResponse } from 'anongto';
import { z } from 'zod';
import { accountSummary, batchSummary, chartsSummary, resultLine, solveSummary } from './format.js';

export const SERVER_NAME = 'anongto';
export const SERVER_VERSION = '0.1.0';
export const DEFAULT_CHART = '6m-nl500-o2_5-d100';

// ---- shared argument descriptions ------------------------------------------------------------------------------------
const CARDS =
  'Cards are rank + suit, ranks 2-9 T J Q K A, suits c d h s: "Jh9s4d" (flop), "Jh9s4d2c" (turn), "Jh9s4d2c7h" (river).';
const ACTIONS =
  'Actions: "check", "call", "fold", "allin", "bet 3.25" (a bet of 3.25 big blinds), "raise 11" (a raise TO 11 bb in total on this street). ' +
  'Amounts are always in big blinds, not percentages.';
const RANGE =
  'Range text, comma-separated, each item optionally weighted 0-1 with ":w"; later items override earlier ones. ' +
  'Examples: "AA, KK", "AKs" (suited), "AKo" (offsuit), "AK" (both), "22+" (every pair 22 and up), "ATs+" (ATs-AKs), ' +
  '"77-99", "K9o-KQo" (spans), "AhKh" (one combo), "AQs:0.5" (half weight). A full range: "22+, A2s+, K9s+, QTs+, JTs, ATo+, KQo".';
const detail = z
  .enum(['summary', 'classes', 'combos'])
  .default('summary')
  .describe(
    '"summary" (default): the actions with frequency and EV only, small. "classes": also every hand class (AKs, 77, ...) with its strategy, large (~30-60 KB). "combos": every combo, very large. Prefer "summary", or "classes" with focus_hands.',
  );
const focusHands = z
  .array(z.string())
  .max(30)
  .optional()
  .describe(
    'Hands to report on, e.g. ["AKs", "QJs", "77"] (or combos like "AhKh" with detail "combos"). When given, the answer is fetched with per-hand detail, the summary lists each hand\'s strategy, and the JSON keeps only these hands.',
  );
const actionList = (what: string) => z.array(z.string()).max(12).optional().describe(`${what} ${ACTIONS}`);

// ---- results -----------------------------------------------------------------------------------------------------------
const ok = (summary: string, data: unknown): CallToolResult => ({
  content: [
    { type: 'text', text: summary },
    { type: 'text', text: JSON.stringify(data) },
  ],
});
function fail(e: unknown): CallToolResult {
  let text: string;
  if (e instanceof RateLimitError && e.quotaExceeded) text = `quota_exceeded: ${e.message}. The key's daily quota is used; it resets at 00:00 UTC. Do not retry today.`;
  else if (e instanceof AnonGTOError) {
    text = e.code ? `${e.code}${e.status ? ` (HTTP ${e.status})` : ''}: ${e.message}` : e.message;
    if (e.code === 'missing_api_key' || e.code === 'unauthorized') text += '\nSet ANONGTO_API_KEY (an agto_… key from https://anongto.com/api/) in this MCP server\'s environment.';
  } else text = `error: ${(e as Error)?.message ?? String(e)}`;
  return { isError: true, content: [{ type: 'text', text }] };
}
async function run(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (e) {
    return fail(e);
  }
}

/** keep only the asked-for hands in the JSON (the answers with every class are large) */
function focus(a: SolveResponse, hands?: string[]): SolveResponse {
  if (!hands?.length || !a.hands) return a;
  return { ...a, hands: Object.fromEntries(hands.filter((h) => a.hands![h]).map((h) => [h, a.hands![h]!])) };
}
const detailFor = (d: 'summary' | 'classes' | 'combos', hands?: string[]) => (hands?.length && d === 'summary' ? 'classes' : d);

export interface CreateServerOptions {
  client?: AnonGTO;
}

export function createServer(opts: CreateServerOptions = {}): McpServer {
  const client = opts.client ?? new AnonGTO();
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        'AnonGTO solves heads-up No-Limit Hold\'em spots: the GTO strategy (action frequencies) and EV of the player to act. ' +
        'Use solve_chart_spot for standard 6-max cash game lines (both ranges come from our preflop charts); use solve_spot for any postflop spot with your own ranges, pot and stack. ' +
        'All amounts are in big blinds. Each solve uses one request of the key\'s daily quota. For study and analysis, not for use during play.',
    },
  );

  server.registerTool(
    'solve_spot',
    {
      title: 'Solve a postflop spot (custom ranges)',
      description:
        'Solve one postflop decision with your own ranges: returns the GTO strategy (each action\'s frequency and EV in bb) for the player to act, out of position (oop) or in position (ip). ' +
        'Give the board (3, 4 or 5 cards: the street is read from it), the pot and effective stack at the START of this street, both ranges, and this street\'s actions so far in `line` (out of position acts first). ' +
        'An empty line asks for OOP\'s first decision; ["check"] asks for IP after a check; ["check", "bet 4.5"] asks for OOP facing a 4.5 bb bet. ' +
        `Flop and turn are solved by neural networks, rivers exactly; ~0.05-0.5 s. ${CARDS}`,
      inputSchema: {
        board: z.string().describe(`3-5 distinct cards, e.g. "Jh9s4d". ${CARDS}`),
        pot_bb: z.number().positive().describe('The pot at the start of this street, in big blinds (e.g. 5.5 after a 2.5 bb open called by the BB, with the SB folded).'),
        stack_bb: z.number().positive().describe('The effective stack at the start of this street, in big blinds (e.g. 97.5).'),
        oop_range: z.string().describe(`The out-of-position player's range (e.g. the BB). ${RANGE}`),
        ip_range: z.string().describe(`The in-position player's range (e.g. the BTN). ${RANGE}`),
        bet_sizes: z
          .array(z.union([z.string(), z.number()]))
          .min(1)
          .max(3)
          .optional()
          .describe('1-3 bet sizes offered to both players: "33%" of the pot, or a number of big blinds. Default ["50%"]. All-in is always offered.'),
        raise_sizes: z.array(z.string()).max(2).optional().describe('Up to 2 raise sizes as % of the pot, e.g. ["60%"] (the default).'),
        line: actionList('This street\'s actions so far, out of position first. Default [] (OOP\'s first decision).'),
        detail,
        focus_hands: focusHands,
        rake: z
          .object({ pct: z.number().min(0).max(10).describe('Rake in % of the pot, e.g. 5'), cap_bb: z.number().min(0).optional().describe('Rake cap in bb, e.g. 4') })
          .optional()
          .describe('Optional rake. None by default.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const body: CustomSolveRequest = {
          board: a.board,
          pot_bb: a.pot_bb,
          stack_bb: a.stack_bb,
          ranges: { oop: a.oop_range, ip: a.ip_range },
          detail: detailFor(a.detail, a.focus_hands),
          ...(a.bet_sizes ? { bet_sizes: a.bet_sizes } : {}),
          ...(a.raise_sizes ? { raise_sizes: a.raise_sizes } : {}),
          ...(a.line ? { line: a.line } : {}),
          ...(a.rake ? { rake: a.rake } : {}),
        };
        const ans = await client.solve(body);
        return ok(solveSummary(ans, client.lastQuota, a.focus_hands), focus(ans, a.focus_hands));
      }),
  );

  server.registerTool(
    'solve_chart_spot',
    {
      title: 'Solve a spot from our preflop charts (chart mode)',
      description:
        'Answer one decision in a standard cash-game line: both players\' ranges come from one of our preflop charts (list_charts), so you only name the actions. ' +
        'Works preflop (from the chart, with each hand\'s EV), on the flop (stored solves; no EVs on the flop), turn (neural network) and river (exact). ' +
        'Preflop actions name the seat: ["BTN raise 2.5", "BB call"]; naming a seat folds every seat before it, so ["BTN raise 2.5", "BB call"] is UTG/HJ/CO/SB folding. [] asks for the first decision (UTG). ' +
        'With a board, preflop must end in a call, and each street before the board\'s last must be closed (end in a call or check-check). Postflop actions list out of position first. ' +
        `Postflop is heads-up and only on preflop lines with stored flops (list_charts shows them); others fail with flop_not_stored. ${CARDS}`,
      inputSchema: {
        chart: z.string().default(DEFAULT_CHART).describe(`A chart id from list_charts. Default "${DEFAULT_CHART}" (6-max, NL500 rake, 2.5x opens, 100 bb deep).`),
        preflop: z
          .array(z.string())
          .max(24)
          .default([])
          .describe('Preflop actions so far, each led by the seat (UTG, HJ, CO, BTN, SB, BB in 6-max): e.g. ["BTN raise 2.5", "BB raise 11", "BTN call"]. Raise sizes are read as the chart\'s nearest.'),
        board: z.string().optional().describe(`Leave out for a preflop decision; 3-5 cards for a postflop one. ${CARDS}`),
        flop: actionList('The flop\'s actions so far (out of position first), e.g. ["check", "bet 1.28", "call"].'),
        turn: actionList('The turn\'s actions so far.'),
        river: actionList('The river\'s actions so far.'),
        detail,
        focus_hands: focusHands,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const body: SolveRequest = {
          chart: a.chart,
          preflop: a.preflop,
          detail: detailFor(a.detail, a.focus_hands),
          ...(a.board ? { board: a.board } : {}),
          ...(a.flop ? { flop: a.flop } : {}),
          ...(a.turn ? { turn: a.turn } : {}),
          ...(a.river ? { river: a.river } : {}),
        };
        const ans = await client.solve(body);
        return ok(solveSummary(ans, client.lastQuota, a.focus_hands), focus(ans, a.focus_hands));
      }),
  );

  server.registerTool(
    'list_charts',
    {
      title: 'List the preflop charts',
      description:
        'List the preflop charts solve_chart_spot answers from: each chart\'s id, table size, stack depth, rake and open size, its seats, and the preflop lines that have stored flops (only those can go postflop). Needs no key and uses no quota.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      run(async () => {
        const r = await client.charts();
        return ok(chartsSummary(r.charts ?? []), r);
      }),
  );

  server.registerTool(
    'get_account',
    {
      title: 'Show the API key\'s plan and usage',
      description: 'Show the API key\'s tier, limits (per day, per minute, concurrency, batch size), and usage today and over the last 30 days. Uses no quota.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      run(async () => {
        const r = await client.account();
        // never hand the webhook secret to the model
        const { webhook_secret, ...rest } = r;
        return ok(accountSummary(r), { ...rest, webhook_secret: webhook_secret ? '(set; not shown)' : null });
      }),
  );

  server.registerTool(
    'create_batch',
    {
      title: 'Queue many solves as a batch',
      description:
        'Queue many solves to be answered in the background, e.g. one spot across many boards. Each request is a /v1/solve body: custom ranges ' +
        '{ "board", "pot_bb", "stack_bb", "ranges": { "oop", "ip" }, "bet_sizes"?, "raise_sizes"?, "line"?, "detail"?, "rake"? } or chart mode ' +
        '{ "chart", "preflop"?, "board"?, "flop"?, "turn"?, "river"?, "detail"? } (same notation as solve_spot / solve_chart_spot). ' +
        'Returns the batch id at once; follow it with get_batch and read answers with get_batch_results. Each item counts against the daily quota. ' +
        'Use "detail": "summary" in each request unless you need per-hand strategies.',
      inputSchema: {
        requests: z.array(z.record(z.string(), z.unknown())).min(1).max(5000).describe('The solve bodies, in order (results keep these indexes).'),
        webhook_url: z.string().url().optional().describe('Optional https URL (public host) to receive a signed POST when the batch ends.'),
        metadata: z.record(z.string(), z.unknown()).optional().describe('Optional object (up to 4 KB) kept on the batch, e.g. { "study": "BTN vs BB single-raised pots" }.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const b = await client.batches.create({
          requests: a.requests as unknown as SolveRequest[],
          ...(a.webhook_url ? { webhook_url: a.webhook_url } : {}),
          ...(a.metadata ? { metadata: a.metadata } : {}),
        });
        return ok(`${batchSummary(b)}\nPoll get_batch with id "${b.id}" until status is "completed", then call get_batch_results.`, b);
      }),
  );

  server.registerTool(
    'get_batch',
    {
      title: 'Show a batch\'s progress',
      description:
        'Show a batch\'s status (queued, running, waiting_for_quota, completed, cancelled) and how many items are done, failed and pending. "waiting_for_quota" means the key\'s daily quota is used; the batch resumes after 00:00 UTC.',
      inputSchema: { id: z.string().describe('The batch id, "bat_…".') },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const b = await client.batches.get(a.id);
        return ok(batchSummary(b), b);
      }),
  );

  server.registerTool(
    'get_batch_results',
    {
      title: 'Read a batch\'s answers',
      description:
        'Read a batch\'s answers, one page at a time, in request order: each item is done (with the solve answer), failed (with the error code and message) or still queued. ' +
        'The summary has one line per item; the JSON has the full answers. Use offset/limit to page; next_offset is null on the last page.',
      inputSchema: {
        id: z.string().describe('The batch id, "bat_…".'),
        offset: z.number().int().min(0).default(0).describe('The first item index to return. Default 0.'),
        limit: z.number().int().min(1).max(500).default(50).describe('Items per page, up to 500. Default 50 (answers with per-hand detail are large).'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const p = await client.batches.resultsPage(a.id, { offset: a.offset, limit: a.limit });
        const lines = [batchSummary(p.batch), ...p.results.map(resultLine)];
        if (p.next_offset !== null) lines.push(`more: call again with offset ${p.next_offset}`);
        return ok(lines.join('\n'), p);
      }),
  );

  return server;
}
