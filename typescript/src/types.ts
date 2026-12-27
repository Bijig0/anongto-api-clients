/** Request and response shapes of the AnonGTO Solver API (v1). Field names are the API's own (snake_case). */

export type Detail = 'summary' | 'classes' | 'combos';
export type Street = 'preflop' | 'flop' | 'turn' | 'river';
/** "Jh9s4d" or ["Jh", "9s", "4d"]: 3, 4 or 5 distinct cards. */
export type Board = string | string[];
/** Range text ("AA, AKs, AQs:0.5, 22+, ATs+, 77-99, K9o-KQo, AhKh") or 1,326 weights. */
export type Range = string | number[];
/**
 * One action: "check", "call", "fold", "allin", "bet 3.25" (a bet of 3.25 bb) or "raise 11" (a raise to 11 bb in total
 * on this street). Chart-mode preflop actions may lead with the seat: "BTN raise 2.5".
 */
export type ActionText = string;

// ---- solve requests --------------------------------------------------------------------------------------------------
/** Custom ranges: your own ranges, pot, stack and bet sizes for one postflop street. */
export interface CustomSolveRequest {
  chart?: never;
  /** 3, 4 or 5 cards; the street is read from it. */
  board: Board;
  /** The pot at the start of this street, in bb. */
  pot_bb: number;
  /** The effective stack at the start of this street, in bb. */
  stack_bb: number;
  ranges: { oop: Range; ip: Range };
  /** 1-3 sizes: "33%" of the pot or bb amounts. Default ["50%"]. All-in is always offered. */
  bet_sizes?: Array<string | number>;
  /** Up to 2, like "60%". Default ["60%"]. */
  raise_sizes?: string[];
  /** This street's actions so far, out of position first. Default []. */
  line?: ActionText[];
  detail?: Detail;
  rake?: { pct: number; cap_bb?: number };
}

/** Chart mode: one of our preflop charts and the actions so far. */
export interface ChartSolveRequest {
  /** A chart id from GET /v1/charts, e.g. "6m-nl500-o2_5-d100". */
  chart: string;
  /** Preflop actions so far, e.g. ["BTN raise 2.5", "BB call"]. [] asks for the first decision. */
  preflop?: ActionText[];
  /** Leave out for a preflop decision. */
  board?: Board;
  flop?: ActionText[];
  turn?: ActionText[];
  river?: ActionText[];
  detail?: Detail;
}

/** A /v1/solve body: chart mode when it has `chart`, custom ranges otherwise. */
export type SolveRequest = ChartSolveRequest | CustomSolveRequest;

// ---- solve answers ---------------------------------------------------------------------------------------------------
export interface SolveAction {
  action: string;
  frequency: number;
  ev_bb: number | null;
}
export interface HandStrategy {
  combos?: number;
  weight: number;
  ev_bb: number | null;
  strategy: Record<string, number>;
}
export interface QuotaBody {
  used: number;
  limit: number;
  total_used?: number;
  total_limit?: number;
}
export interface Timing {
  server_ms: number;
  solve_ms: number;
  server?: string;
}

interface SolveResponseBase {
  id: string;
  street: Street;
  board?: string;
  to_act: string;
  pot_bb: number;
  to_call_bb: number;
  ev_bb: number | null;
  actions: SolveAction[];
  /** With detail classes or combos: keyed by hand ("AKs", "AhKh"). Look hands up by name. */
  hands?: Record<string, HandStrategy>;
  accuracy_pct_pot?: number | null;
  solve_ms?: number;
  stopped_by?: 'accuracy' | 'time';
  quota?: QuotaBody;
  timing?: Timing;
}
export interface CustomSolveResponse extends SolveResponseBase {
  mode?: undefined;
  /** "oop" or "ip". */
  to_act: 'oop' | 'ip';
}
export interface ChartSolveResponse extends SolveResponseBase {
  mode: 'chart';
  chart: string;
  /** The preflop line as read, folds included. */
  preflop: string[];
  positions?: { oop: string; ip: string };
  source: 'chart' | 'flop_db' | 'solver';
  notes?: string[];
}
export type SolveResponse = CustomSolveResponse | ChartSolveResponse;

// ---- charts, demo, status --------------------------------------------------------------------------------------------
export interface Chart {
  id: string;
  table: string;
  depth_bb: number;
  rake: string;
  open: string;
  seats: string[];
  /** Preflop lines with stored flops, e.g. "BTN raise 2.5, BB call". */
  flop_lines: string[];
}
export interface ChartsResponse {
  charts: Chart[];
  built_at?: string;
}
export type DemoResponse = Record<string, unknown>;
export interface StatusResponse {
  ok: boolean;
  status: 'operational' | 'degraded';
  parts: Record<string, boolean>;
  checked_at: string;
  uptime_90d_pct: number | null;
  days: Array<{ day: string; checks: number; uptime_pct: number }>;
}

// ---- account ---------------------------------------------------------------------------------------------------------
export interface AccountResponse {
  key: {
    name: string;
    prefix: string;
    tier: string;
    tier_label: string;
    source: string;
    email: string | null;
    created_at: string;
    expires_at: string | null;
  };
  limits: {
    per_day: number;
    per_min: number;
    concurrency: number;
    batch_max_items: number;
    webhooks: boolean;
    total_cap: number | null;
  };
  usage: {
    today: { used: number; limit: number; resets_at: string };
    total?: { used: number; limit: number };
    days: Array<{ day: string; total: number; by_street: Record<string, number> }>;
  };
  billing: { managed: boolean };
  /** The secret batch webhooks are signed with (null when webhooks are not in the plan). */
  webhook_secret: string | null;
}
export interface RotateKeyResponse {
  key: string;
  prefix: string;
  previous_key_stops_at: string;
}
export interface WebhookSecretResponse {
  webhook_secret: string;
}

// ---- batches ---------------------------------------------------------------------------------------------------------
export type BatchStatus = 'queued' | 'running' | 'waiting_for_quota' | 'completed' | 'cancelled';
export interface Batch {
  id: string;
  object: 'batch';
  status: BatchStatus;
  total: number;
  done: number;
  failed: number;
  pending: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  webhook_url: string | null;
  webhook_status: string | null;
  metadata: Record<string, unknown> | null;
}
export interface CreateBatchRequest {
  requests: SolveRequest[];
  /** https, public host; gets a signed POST when the batch ends. */
  webhook_url?: string;
  /** Up to 4 KB as JSON; returned on the batch. */
  metadata?: Record<string, unknown>;
}
export type BatchResult =
  | { index: number; status: 'done'; http_status: number; response: SolveResponse }
  | { index: number; status: 'failed'; http_status: number; error: { code: ErrorCode; message: string } }
  | { index: number; status: 'queued' | 'cancelled'; http_status: number | null };
export interface BatchResultsPage {
  batch: Batch;
  results: BatchResult[];
  next_offset: number | null;
}

// ---- webhooks --------------------------------------------------------------------------------------------------------
export interface WebhookEvent {
  type: 'batch.completed' | 'batch.cancelled';
  created_at: string;
  data: { batch: Batch };
}

// ---- errors ----------------------------------------------------------------------------------------------------------
export type KnownErrorCode =
  | 'invalid_request' | 'invalid_range' | 'unknown_field' | 'invalid_json' | 'unknown_chart' | 'batch_too_large'
  | 'invalid_webhook_url' | 'unauthorized' | 'missing_api_key' | 'forbidden' | 'not_in_plan' | 'not_found'
  | 'method_not_allowed' | 'body_too_large' | 'line_not_in_tree' | 'line_over' | 'unsolvable' | 'not_in_chart'
  | 'preflop_open' | 'street_open' | 'flop_not_stored' | 'rate_limited' | 'quota_exceeded' | 'too_many_batches'
  | 'busy' | 'timeout' | 'not_ready' | 'internal' | 'connection_error';
/** The API's error codes; any newer code still type-checks as a string. */
export type ErrorCode = KnownErrorCode | (string & {});
export interface ErrorBody {
  error: { code: ErrorCode; message: string };
}

/** What the key has left, from the last response's X-Quota-* headers. */
export interface QuotaInfo {
  limit: number | null;
  remaining: number | null;
  totalLimit: number | null;
  totalRemaining: number | null;
  serverTiming: string | null;
}

// Strict v1 starter types. Keep the legacy types available for callers on older services.
type CheckOrCall = { type: 'check' | 'call' | 'fold' | 'all_in'; to_bb?: never };
type Pre = { seat: string } & (CheckOrCall | { type: 'raise'; to_bb: number });
type Post = CheckOrCall | { type: 'bet' | 'raise'; to_bb: number };
type SingleCard = { card: string; actions: Post[] };
type TextPlayer = { seat: string; stack_bb: number; range: { text: string } };
type StrictOptions = { include?: { hand_classes?: boolean; combos?: boolean; hole_cards?: [string, string] } };

export interface StrictHandRequest extends StrictOptions {
  table: { seats: number; stack_bb: number; rake: null | { pct: number; cap_bb: number } };
  streets: {
    preflop: Pre[];
    flop?: { cards: [string, string, string]; actions: Post[] };
    turn?: SingleCard;
    river?: SingleCard;
  };
  players?: never;
  board?: never;
  pot_bb?: never;
}
export interface StrictRangesRequest extends StrictOptions {
  board: string[];
  pot_bb: number;
  players: [TextPlayer, TextPlayer] | [TextPlayer, TextPlayer, TextPlayer];
  actions?: Post[];
  table?: never;
  streets?: never;
}
export type StrictSolveRequest = StrictHandRequest | StrictRangesRequest;
export interface StrictSolveResponse {
  id: string;
  street: Street;
  board?: string[];
  to_act: string;
  pot_bb: number;
  to_call_bb: number;
  actions: {
    label: string;
    type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in';
    to_bb?: number;
    frequency: number;
    ev_bb?: number | null;
  }[];
  [extra: string]: unknown;
}
