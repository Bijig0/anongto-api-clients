import {
  AnonGTOError,
  APIConnectionError,
  APITimeoutError,
  AuthenticationError,
  RateLimitError,
  ServiceUnavailableError,
  errorFor,
} from './errors.js';
import type {
  AccountResponse,
  Batch,
  BatchResult,
  BatchResultsPage,
  ChartSolveRequest,
  ChartSolveResponse,
  ChartsResponse,
  CreateBatchRequest,
  CustomSolveRequest,
  CustomSolveResponse,
  DemoResponse,
  Detail,
  QuotaInfo,
  RotateKeyResponse,
  SolveRequest,
  SolveResponse,
  StrictSolveRequest,
  StrictSolveResponse,
  StatusResponse,
  WebhookSecretResponse,
} from './types.js';
import { VERSION } from './version.js';

export const DEFAULT_BASE_URL = 'https://api.anongto.com';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ClientOptions {
  /** Your agto_… key. Defaults to process.env.ANONGTO_API_KEY where there is a process. Not needed for charts, demo, status. */
  apiKey?: string | null;
  /** Defaults to process.env.ANONGTO_BASE_URL or https://api.anongto.com. */
  baseURL?: string;
  /** Milliseconds per attempt. Default 60000. */
  timeout?: number;
  /** Retries on 429 rate_limited (after Retry-After), 503 busy and 504; never on quota_exceeded. Default 2. */
  maxRetries?: number;
  /** The longest Retry-After (seconds) the client waits for; a longer one is thrown. Default 60. */
  maxRetryWait?: number;
  /** A fetch of your own (default: the global fetch). */
  fetch?: FetchLike;
  /** Extra headers on every request. */
  defaultHeaders?: Record<string, string>;
}

export interface RequestOptions {
  signal?: AbortSignal;
  timeout?: number;
  maxRetries?: number;
}

export interface WaitOptions extends RequestOptions {
  /** Fixed seconds between polls. Defaults to 2 with backoff during quota waits. */
  poll?: number;
  /** Seconds to wait at most; then an APITimeoutError. Default: no limit. */
  timeout?: number;
}

const env = (name: string): string | undefined => {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.[name] || undefined;
};
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal!.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
const batchPath = (id: string) => {
  if (typeof id !== 'string' || !id || id.includes('/')) throw new TypeError(`not a batch id: ${JSON.stringify(id)}`);
  return `/v1/batches/${encodeURIComponent(id)}`;
};
const FINISHED = new Set(['completed', 'cancelled']);

function quotaFrom(h: Headers): QuotaInfo | null {
  if (h.get('x-quota-limit') === null && h.get('x-quota-remaining') === null) return null;
  const n = (k: string) => {
    const v = h.get(k);
    if (v === null) return null;
    const x = Number(v);
    return Number.isFinite(x) ? x : null;
  };
  return {
    limit: n('x-quota-limit'),
    remaining: n('x-quota-remaining'),
    totalLimit: n('x-quota-total-limit'),
    totalRemaining: n('x-quota-total-remaining'),
    serverTiming: h.get('server-timing'),
  };
}

/** The batch routes: `client.batches.create(...)`, `.get`, `.list`, `.cancel`, `.results` (async iterator), `.wait`. */
export class Batches {
  constructor(private readonly client: AnonGTO) {}

  /** POST /v1/batches: many solve bodies answered in the background (202, status "queued"). */
  create(body: CreateBatchRequest, opts?: RequestOptions): Promise<Batch> {
    return this.client.request<Batch>('POST', '/v1/batches', { body, ...opts });
  }
  /** GET /v1/batches/{id}: its progress. */
  get(id: string, opts?: RequestOptions): Promise<Batch> {
    return this.client.request<Batch>('GET', batchPath(id), opts);
  }
  /** GET /v1/batches: this key's last 50 batches, newest first. */
  async list(opts?: RequestOptions): Promise<Batch[]> {
    return (await this.client.request<{ batches: Batch[] }>('GET', '/v1/batches', opts)).batches;
  }
  /** POST /v1/batches/{id}/cancel: items not started yet are dropped. */
  cancel(id: string, opts?: RequestOptions): Promise<Batch> {
    return this.client.request<Batch>('POST', `${batchPath(id)}/cancel`, opts);
  }
  /** GET /v1/batches/{id}/results: one page (limit up to 500). */
  resultsPage(id: string, page: { offset?: number; limit?: number } = {}, opts?: RequestOptions): Promise<BatchResultsPage> {
    const offset = Math.max(0, Math.floor(page.offset ?? 0));
    const limit = Math.min(500, Math.max(1, Math.floor(page.limit ?? 500)));
    return this.client.request<BatchResultsPage>('GET', `${batchPath(id)}/results`, { ...opts, query: { offset, limit } });
  }
  /**
   * Every result of a batch, in order, page after page: `for await (const r of client.batches.results(id))`.
   * Items not answered yet have status "queued"; call `wait` first to get them all answered.
   */
  async *results(id: string, opts: RequestOptions & { pageSize?: number } = {}): AsyncGenerator<BatchResult, void, undefined> {
    let offset: number | null = 0;
    while (offset !== null) {
      const page: BatchResultsPage = await this.resultsPage(id, { offset, limit: opts.pageSize ?? 500 }, opts);
      yield* page.results;
      offset = typeof page.next_offset === 'number' && page.next_offset > offset ? page.next_offset : null;
    }
  }
  /**
   * Poll until the batch is "completed" or "cancelled" and return it. A key out of quota waits ("waiting_for_quota")
   * until 00:00 UTC: set `timeout` (seconds) to stop waiting.
   */
  async wait(id: string, opts: WaitOptions = {}): Promise<Batch> {
    const poll = (opts.poll ?? 2) * 1000;
    let delay = poll;
    const deadline = opts.timeout === undefined ? null : Date.now() + opts.timeout * 1000;
    const reqOpts: RequestOptions = { signal: opts.signal, maxRetries: opts.maxRetries };
    for (;;) {
      const b = await this.get(id, reqOpts);
      if (FINISHED.has(b.status)) return b;
      const now = Date.now();
      const remaining = deadline === null ? Infinity : deadline - now;
      if (poll > remaining)
        throw new APITimeoutError(`batch ${id} still ${b.status} after ${opts.timeout}s (${b.done} done of ${b.total})`, { code: 'timeout' });
      if (opts.poll === undefined && b.status === 'waiting_for_quota') {
        const untilReset = 86_400_000 - (now % 86_400_000);
        await this.client.sleep(Math.min(delay, remaining, untilReset), opts.signal);
        delay = Math.min(60_000, delay * 2);
      } else {
        delay = poll;
        await this.client.sleep(poll, opts.signal);
      }
    }
  }
}

/** A client for the AnonGTO Solver API. Create one and reuse it. */
export class AnonGTO {
  apiKey: string | null;
  readonly baseURL: string;
  readonly timeout: number;
  readonly maxRetries: number;
  readonly maxRetryWait: number;
  /** Quota from the last response that carried X-Quota-* headers (solves, and their refusals). */
  lastQuota: QuotaInfo | null = null;
  readonly batches: Batches;
  private readonly fetchImpl: FetchLike;
  private readonly defaultHeaders: Record<string, string>;
  /** @internal tests replace it */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void> = sleep;

  constructor(opts: ClientOptions = {}) {
    this.apiKey = opts.apiKey !== undefined ? opts.apiKey || null : env('ANONGTO_API_KEY') ?? null;
    this.baseURL = (opts.baseURL ?? env('ANONGTO_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeout = opts.timeout ?? 60_000;
    this.maxRetries = Math.max(0, Math.floor(opts.maxRetries ?? 2));
    this.maxRetryWait = opts.maxRetryWait ?? 60;
    const f = opts.fetch ?? (globalThis.fetch as FetchLike | undefined);
    if (!f) throw new Error('no fetch: use Node 18+ or pass { fetch }');
    this.fetchImpl = opts.fetch ? f : (input, init) => globalThis.fetch(input, init);
    this.defaultHeaders = opts.defaultHeaders ?? {};
    this.batches = new Batches(this);
  }

  /** Send a strict v1 hand or custom text ranges. Semantic validation belongs to the provider. */
  solveStrict(body: StrictSolveRequest, opts?: RequestOptions): Promise<StrictSolveResponse> {
    return this.request<StrictSolveResponse>('POST', '/v1/solve', { body, ...opts });
  }
  /** @deprecated Legacy request and response types. Use solveStrict for the strict endpoint. */
  solve(body: ChartSolveRequest, opts?: RequestOptions): Promise<ChartSolveResponse>;
  solve(body: CustomSolveRequest, opts?: RequestOptions): Promise<CustomSolveResponse>;
  solve(body: SolveRequest, opts?: RequestOptions): Promise<SolveResponse>;
  solve(body: SolveRequest, opts?: RequestOptions): Promise<SolveResponse> {
    return this.request<SolveResponse>('POST', '/v1/solve', { body, ...opts });
  }
  /** @deprecated Legacy endpoint. The public strict hand API chooses a chart from the table. */
  charts(opts?: RequestOptions): Promise<ChartsResponse> {
    return this.request<ChartsResponse>('GET', '/v1/charts', { ...opts, auth: false });
  }
  /** GET /v1/demo (no key): a saved answer for a fixed spot; without a preset, the list of presets. */
  demo(params: { preset?: string; detail?: Detail } = {}, opts?: RequestOptions): Promise<DemoResponse> {
    return this.request<DemoResponse>('GET', '/v1/demo', { ...opts, auth: false, query: params });
  }
  /** GET /v1/status (no key): is every part up, and the uptime of the last 90 days. */
  status(opts?: RequestOptions): Promise<StatusResponse> {
    return this.request<StatusResponse>('GET', '/v1/status', { ...opts, auth: false });
  }
  /** GET /v1/account: this key's tier, limits, usage by day and street, and webhook secret. */
  account(opts?: RequestOptions): Promise<AccountResponse> {
    return this.request<AccountResponse>('GET', '/v1/account', opts);
  }
  /** POST /v1/account/rotate: a new key (the old one works until previous_key_stops_at). The client switches to it unless useNewKey is false. */
  async rotateKey(opts: RequestOptions & { useNewKey?: boolean } = {}): Promise<RotateKeyResponse> {
    const out = await this.request<RotateKeyResponse>('POST', '/v1/account/rotate', opts);
    if (opts.useNewKey !== false && out.key) this.apiKey = out.key;
    return out;
  }
  /** POST /v1/account/webhook-secret: a new webhook signing secret (the old one stops at once). */
  rollWebhookSecret(opts?: RequestOptions): Promise<WebhookSecretResponse> {
    return this.request<WebhookSecretResponse>('POST', '/v1/account/webhook-secret', opts);
  }

  /** @internal one call, with the retry rules */
  async request<T>(
    method: 'GET' | 'POST',
    path: string,
    o: RequestOptions & { body?: unknown; query?: Record<string, string | number | undefined>; auth?: boolean } = {},
  ): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json', ...this.defaultHeaders };
    // servers and edge runtimes only: in a browser an extra header would fail the CORS preflight
    if (typeof (globalThis as { document?: unknown }).document === 'undefined') headers['user-agent'] = `anongto-js/${VERSION}`;
    if (o.auth !== false && !this.apiKey)
      throw new AuthenticationError('no API key: pass new AnonGTO({ apiKey }) or set ANONGTO_API_KEY (get one at https://anongto.com/api/)', { code: 'missing_api_key' });
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    let url = this.baseURL + path;
    if (o.query) {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(o.query)) if (v !== undefined && v !== null) q.set(k, String(v));
      const s = q.toString();
      if (s) url += `?${s}`;
    }
    let body: string | undefined;
    if (o.body !== undefined || method === 'POST') {
      body = o.body === undefined ? '{}' : JSON.stringify(o.body);
      headers['content-type'] = 'application/json';
    }

    // A gateway error can arrive after a batch or a rotation has already committed.
    // Keep the established solve retry policy. New write routes default to a single attempt.
    const replay = method === 'GET' || path === '/v1/solve' ||
      /^\/v1\/batches\/bat_[a-f0-9]{20}\/cancel$/.test(path);
    const maxRetries = replay ? Math.max(0, o.maxRetries ?? this.maxRetries) : 0;
    const timeout = o.timeout ?? this.timeout;
    for (let attempt = 0; ; attempt++) {
      const ctl = new AbortController();
      const onAbort = () => ctl.abort(o.signal!.reason);
      if (o.signal?.aborted) throw o.signal.reason;
      o.signal?.addEventListener('abort', onAbort, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctl.abort();
      }, timeout);
      let res: Response;
      let text: string;
      try {
        res = await this.fetchImpl(url, { method, headers, body, signal: ctl.signal });
        text = await res.text();
      } catch (e) {
        if (timedOut) throw new APITimeoutError(`no answer from ${url} within ${timeout} ms`, { code: 'timeout', cause: e });
        if (o.signal?.aborted) throw e;
        throw new APIConnectionError(`could not reach ${url}: ${(e as Error)?.message ?? e}`, { code: 'connection_error', cause: e });
      } finally {
        clearTimeout(timer);
        o.signal?.removeEventListener('abort', onAbort);
      }
      const q = quotaFrom(res.headers);
      if (q) this.lastQuota = q;
      let parsed: unknown = undefined;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = undefined;
        }
      }
      if (res.ok) {
        if (parsed === undefined && text) throw new AnonGTOError('the answer was not JSON', { status: res.status, headers: res.headers });
        return parsed as T;
      }
      const err = errorFor(res.status, parsed, res.headers);
      const wait = this.retryWait(err, attempt, maxRetries);
      if (wait === null) throw err;
      await this.sleep(wait, o.signal);
    }
  }

  /** ms to wait before retrying, or null to throw */
  private retryWait(err: AnonGTOError, attempt: number, maxRetries: number): number | null {
    if (attempt >= maxRetries) return null;
    const retryable =
      (err.status === 429 && err.code === 'rate_limited') || (err.status === 503 && err.code === 'busy') || err.status === 504;
    if (!retryable) return null;
    const after = err instanceof RateLimitError || err instanceof ServiceUnavailableError ? err.retryAfter : null;
    if (after !== null) return after <= this.maxRetryWait ? after * 1000 : null;
    return Math.min(8000, 500 * 2 ** attempt) * (0.75 + Math.random() * 0.5);
  }
}
