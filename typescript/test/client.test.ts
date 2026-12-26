import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnonGTO,
  AnonGTOError,
  APIConnectionError,
  APITimeoutError,
  AuthenticationError,
  InternalServerError,
  InvalidRequestError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
  ServiceUnavailableError,
  type Batch,
  type ChartSolveResponse,
  type CustomSolveResponse,
} from '../src/index.js';

const BASE = 'https://api.test';
const KEY = 'agto_testkey0000000000000000000000000';
const BID = 'bat_0123456789abcdef0123';
const ANSWER = {
  id: 'slv_1', street: 'flop', board: 'Jh9s4d', to_act: 'oop', pot_bb: 5.5, to_call_bb: 0, ev_bb: 1.3,
  actions: [{ action: 'check', frequency: 0.6, ev_bb: 1.2 }, { action: 'bet 2.75', frequency: 0.4, ev_bb: 1.5 }],
};
const batch = (status: Batch['status'] = 'queued', extra: Partial<Batch> = {}): Batch => ({
  id: BID, object: 'batch', status, total: 2, done: 0, failed: 0, pending: 2, created_at: '2026-11-24T00:00:00.000Z',
  started_at: null, finished_at: null, webhook_url: null, webhook_status: null, metadata: null, ...extra,
});
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const err = (status: number, code: string, headers: Record<string, string> = {}, message = 'how to fix it') =>
  json(status, { error: { code, message } }, headers);

type Call = { url: string; init: RequestInit };
function mock(...responses: Array<Response | ((c: Call) => Response) | Error>) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const c = { url, init };
    calls.push(c);
    const r = responses.length > 1 ? responses.shift()! : responses[0]!;
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r(c) : r.clone();
  });
  return { fetch, calls };
}
function client(m: ReturnType<typeof mock>, opts: Record<string, unknown> = {}) {
  const c = new AnonGTO({ apiKey: KEY, baseURL: BASE, fetch: m.fetch, ...opts });
  const sleeps: number[] = [];
  c.sleep = async (ms) => void sleeps.push(ms);
  return { c, sleeps };
}
const hdr = (c: Call, k: string) => (c.init.headers as Record<string, string>)[k];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('solve', () => {
  it('sends the key and body, reads the quota headers', async () => {
    const m = mock(json(200, ANSWER, { 'x-quota-limit': '2000', 'x-quota-remaining': '1999', 'server-timing': 'server;dur=5' }));
    const { c } = client(m);
    const a: CustomSolveResponse = await c.solve({ board: 'Jh9s4d', pot_bb: 5.5, stack_bb: 97.5, ranges: { oop: '22+', ip: '22+' } });
    expect(a.actions[1]!.action).toBe('bet 2.75');
    const call = m.calls[0]!;
    expect(call.url).toBe(`${BASE}/v1/solve`);
    expect(call.init.method).toBe('POST');
    expect(hdr(call, 'authorization')).toBe(`Bearer ${KEY}`);
    expect(hdr(call, 'content-type')).toBe('application/json');
    expect(hdr(call, 'user-agent')).toMatch(/^anongto-js\//);
    expect(JSON.parse(call.init.body as string)).toEqual({ board: 'Jh9s4d', pot_bb: 5.5, stack_bb: 97.5, ranges: { oop: '22+', ip: '22+' } });
    expect(c.lastQuota).toEqual({ limit: 2000, remaining: 1999, totalLimit: null, totalRemaining: null, serverTiming: 'server;dur=5' });
  });

  it('types chart mode by the chart field', async () => {
    const m = mock(json(200, { ...ANSWER, mode: 'chart', chart: '6m', preflop: [], source: 'chart', to_act: 'BTN' }));
    const { c } = client(m);
    const a: ChartSolveResponse = await c.solve({ chart: '6m-nl500-o2_5-d100', preflop: [] });
    expect(a.source).toBe('chart');
  });

  it('reads ANONGTO_API_KEY and ANONGTO_BASE_URL', async () => {
    vi.stubEnv('ANONGTO_API_KEY', 'agto_fromenv');
    vi.stubEnv('ANONGTO_BASE_URL', 'http://127.0.0.1:1/');
    const m = mock(json(200, ANSWER));
    const c = new AnonGTO({ fetch: m.fetch });
    expect(c.apiKey).toBe('agto_fromenv');
    await c.solve({ chart: 'x' });
    expect(m.calls[0]!.url).toBe('http://127.0.0.1:1/v1/solve');
  });

  it('throws before sending when there is no key', async () => {
    vi.stubEnv('ANONGTO_API_KEY', '');
    const m = mock(json(200, ANSWER));
    const c = new AnonGTO({ baseURL: BASE, fetch: m.fetch });
    await expect(c.account()).rejects.toMatchObject({ name: 'AuthenticationError', code: 'missing_api_key' });
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it('uses the global fetch by default', async () => {
    const m = mock(json(200, { charts: [] }));
    vi.stubGlobal('fetch', m.fetch);
    const c = new AnonGTO({ apiKey: null, baseURL: BASE });
    expect(await c.charts()).toEqual({ charts: [] });
    expect(hdr(m.calls[0]!, 'authorization')).toBeUndefined();
  });
});

describe('errors', () => {
  it.each([
    [400, 'invalid_range', InvalidRequestError],
    [413, 'body_too_large', InvalidRequestError],
    [422, 'flop_not_stored', InvalidRequestError],
    [401, 'unauthorized', AuthenticationError],
    [403, 'not_in_plan', PermissionDeniedError],
    [404, 'not_found', NotFoundError],
    [500, 'internal', InternalServerError],
    [503, 'not_ready', ServiceUnavailableError],
  ] as const)('%i %s', async (status, code, cls) => {
    const m = mock(err(status, code, { 'x-request-id': 'req_1' }));
    const { c, sleeps } = client(m);
    const e = await c.solve({ chart: 'x' }).catch((x) => x);
    expect(e).toBeInstanceOf(cls);
    expect(e).toBeInstanceOf(AnonGTOError);
    expect(e).toMatchObject({ status, code, requestId: 'req_1', name: cls.name });
    expect(e.message).toBe("how to fix it");
    expect(sleeps).toEqual([]);
    expect(m.fetch).toHaveBeenCalledTimes(1);
  });

  it('wraps network failures and timeouts', async () => {
    const { c } = client(mock(new TypeError('fetch failed')));
    await expect(c.status()).rejects.toBeInstanceOf(APIConnectionError);
    const slow = new AnonGTO({
      apiKey: KEY, baseURL: BASE, timeout: 20,
      fetch: (_u, init) => new Promise((_, rej) => init.signal!.addEventListener('abort', () => rej(new Error('aborted')))),
    });
    await expect(slow.status()).rejects.toBeInstanceOf(APITimeoutError);
  });

  it('passes a caller abort through without wrapping', async () => {
    const ctl = new AbortController();
    const c = new AnonGTO({
      apiKey: KEY, baseURL: BASE,
      fetch: (_u, init) => new Promise((_, rej) => init.signal!.addEventListener('abort', () => rej(init.signal!.reason))),
    });
    const p = c.status({ signal: ctl.signal });
    ctl.abort(new Error('mine'));
    await expect(p).rejects.toThrow('mine');
  });
});

describe('retries', () => {
  it('retries rate_limited after Retry-After', async () => {
    const m = mock(err(429, 'rate_limited', { 'retry-after': '3' }), json(200, ANSWER));
    const { c, sleeps } = client(m);
    expect((await c.solve({ chart: 'x' })).id).toBe('slv_1');
    expect(sleeps).toEqual([3000]);
    expect(m.fetch).toHaveBeenCalledTimes(2);
  });

  it('never retries quota_exceeded', async () => {
    const m = mock(err(429, 'quota_exceeded', { 'x-quota-limit': '100', 'x-quota-remaining': '0' }));
    const { c } = client(m);
    const e = await c.solve({ chart: 'x' }).catch((x) => x);
    expect(e).toBeInstanceOf(RateLimitError);
    expect(e.quotaExceeded).toBe(true);
    expect(e.rateLimited).toBe(false);
    expect(m.fetch).toHaveBeenCalledTimes(1);
    expect(c.lastQuota?.remaining).toBe(0);
  });

  it('retries busy and 504 up to maxRetries', async () => {
    const m = mock(err(503, 'busy', { 'retry-after': '1' }), err(504, 'timeout'), err(504, 'timeout'));
    const { c, sleeps } = client(m);
    const e = await c.solve({ chart: 'x' }).catch((x) => x);
    expect(e).toBeInstanceOf(ServiceUnavailableError);
    expect(e.status).toBe(504);
    expect(m.fetch).toHaveBeenCalledTimes(3);
    expect(sleeps[0]).toBe(1000);
    expect(sleeps).toHaveLength(2);
  });

  it('does not retry not_ready, a long Retry-After, or with maxRetries 0', async () => {
    const m1 = mock(err(503, 'not_ready', { 'retry-after': '60' }));
    await expect(client(m1).c.solve({ chart: 'x' })).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(m1.fetch).toHaveBeenCalledTimes(1);
    const m2 = mock(err(429, 'rate_limited', { 'retry-after': '3600' }));
    const e = await client(m2).c.account().catch((x) => x);
    expect(e.retryAfter).toBe(3600);
    expect(m2.fetch).toHaveBeenCalledTimes(1);
    const m3 = mock(err(504, 'timeout'));
    await expect(client(m3, { maxRetries: 0 }).c.solve({ chart: 'x' })).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(m3.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('account', () => {
  it('reads the account, rotates the key and rolls the secret', async () => {
    const m = mock(
      json(200, { key: { tier: 'builder' }, webhook_secret: 'whsec' }),
      json(200, { key: 'agto_new', prefix: 'agto_new', previous_key_stops_at: 't' }),
      json(200, { webhook_secret: 's2' }),
    );
    const { c } = client(m);
    expect((await c.account()).key.tier).toBe('builder');
    expect((await c.rotateKey()).key).toBe('agto_new');
    expect(c.apiKey).toBe('agto_new');
    expect((await c.rollWebhookSecret()).webhook_secret).toBe('s2');
    expect(m.calls.map((x) => `${x.init.method} ${x.url.slice(BASE.length)}`)).toEqual([
      'GET /v1/account', 'POST /v1/account/rotate', 'POST /v1/account/webhook-secret',
    ]);
    expect(hdr(m.calls[2]!, 'authorization')).toBe('Bearer agto_new');
  });

  it('demo sends its query', async () => {
    const m = mock(json(200, {}));
    await client(m).c.demo({ preset: 'flop-bb', detail: 'summary' });
    expect(m.calls[0]!.url).toBe(`${BASE}/v1/demo?preset=flop-bb&detail=summary`);
  });
});

describe('batches', () => {
  it('create, list, get, cancel', async () => {
    const m = mock(json(202, batch()), json(200, { batches: [batch()] }), json(200, batch('running')), json(200, batch('cancelled')));
    const { c } = client(m);
    const b = await c.batches.create({ requests: [{ chart: 'x' }, { chart: 'y' }], webhook_url: 'https://example.com/h', metadata: { a: 1 } });
    expect(b.status).toBe('queued');
    expect(JSON.parse(m.calls[0]!.init.body as string)).toEqual({
      requests: [{ chart: 'x' }, { chart: 'y' }], webhook_url: 'https://example.com/h', metadata: { a: 1 },
    });
    expect((await c.batches.list())[0]!.id).toBe(BID);
    expect((await c.batches.get(BID)).status).toBe('running');
    expect((await c.batches.cancel(BID)).status).toBe('cancelled');
    expect(m.calls[3]!.url).toBe(`${BASE}/v1/batches/${BID}/cancel`);
    expect(() => c.batches.get('../account')).toThrow(TypeError);
  });

  it('wait polls until finished', async () => {
    const m = mock(json(200, batch('queued')), json(200, batch('waiting_for_quota')), json(200, batch('completed', { done: 2, pending: 0 })));
    const { c, sleeps } = client(m);
    expect((await c.batches.wait(BID, { poll: 0.5 })).status).toBe('completed');
    expect(sleeps).toEqual([500, 500]);
    expect(m.fetch).toHaveBeenCalledTimes(3);
  });

  it('backs off only during quota waits and resets on progress', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(3600000);
    const paused = () => json(200, batch('waiting_for_quota'));
    const m = mock(...Array.from({ length: 7 }, paused), json(200, batch('running')), paused(), json(200, batch('completed')));
    const { c, sleeps } = client(m);
    await c.batches.wait(BID);
    expect(sleeps).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000, 2000, 2000]);
  });

  it('wait gives up after its timeout', async () => {
    const m = mock(json(200, batch('running')));
    const { c } = client(m);
    await expect(c.batches.wait(BID, { poll: 1, timeout: 0.5 })).rejects.toBeInstanceOf(APITimeoutError);
  });

  it('results iterates every page', async () => {
    const m = mock((call) => {
      const u = new URL(call.url);
      const off = Number(u.searchParams.get('offset'));
      const lim = Number(u.searchParams.get('limit'));
      const results = Array.from({ length: Math.max(0, Math.min(lim, 5 - off)) }, (_, i) => ({
        index: off + i, status: 'done', http_status: 200, response: ANSWER,
      }));
      return json(200, { batch: batch('completed'), results, next_offset: off + results.length < 5 ? off + results.length : null });
    });
    const { c } = client(m);
    const seen: number[] = [];
    for await (const r of c.batches.results(BID, { pageSize: 2 })) {
      seen.push(r.index);
      if (r.status === 'done') expect(r.response.actions).toHaveLength(2);
    }
    expect(seen).toEqual([0, 1, 2, 3, 4]);
    expect(m.calls.map((x) => new URL(x.url).searchParams.get('offset'))).toEqual(['0', '2', '4']);
  });

  it('caps the page size at 500', async () => {
    const m = mock(json(200, { batch: batch(), results: [], next_offset: null }));
    const { c } = client(m);
    for await (const _ of c.batches.results(BID, { pageSize: 10_000 })) void _;
    expect(new URL(m.calls[0]!.url).searchParams.get('limit')).toBe('500');
  });
});
