# anongto (TypeScript / JavaScript)

The JavaScript client for the [AnonGTO Solver API](https://anongto.com/api/): heads-up NLHE strategies and EVs from preflop to river, in under a second. Amounts are in big blinds.

```bash
npm install anongto
```

Zero runtime dependencies. ESM and CommonJS, full TypeScript types. It uses the global `fetch` and Web Crypto, so it runs on Node 18+, Bun, Deno, Cloudflare Workers, Vercel Edge and in browsers (keep your key on a server, though).

## Quick start

```ts
import { AnonGTO } from 'anongto';

const client = new AnonGTO(); // reads process.env.ANONGTO_API_KEY; create one and reuse it

// custom ranges: your own ranges, pot, stack and sizes for one postflop street
const answer = await client.solve({
  board: 'Jh9s4d',
  pot_bb: 5.5,
  stack_bb: 97.5,
  ranges: { oop: '22-99, A2s-A9s, K9s+, QTs+', ip: '22+, A2s+, K2s+, ATo+' },
  bet_sizes: ['33%', '75%'],
  line: ['check'], // this street's actions so far, out of position first
  detail: 'classes',
});
console.log(answer.to_act, answer.ev_bb);
for (const a of answer.actions) console.log(a.action, a.frequency, a.ev_bb);
console.log(answer.hands?.['AKs']?.strategy);
console.log(client.lastQuota); // { limit: 2000, remaining: 1987, ... }

// chart mode: name one of our preflop charts and the actions so far
const spot = await client.solve({
  chart: '6m-nl500-o2_5-d100',
  preflop: ['BTN raise 2.5', 'BB call'],
  board: 'Jh9s4d2c',
  flop: ['check', 'bet 1.28', 'call'],
});
console.log(spot.source, spot.positions); // typed as ChartSolveResponse
```

`solve` takes a discriminated union: a body with `chart` is a `ChartSolveRequest` (and returns a `ChartSolveResponse`), any other is a `CustomSolveRequest`. Field names are the API's own (snake_case). The full reference is at https://anongto.com/api/docs/.

CommonJS: `const { AnonGTO } = require('anongto');`

## Every method

| Method | Endpoint |
|---|---|
| `solve(body)` | `POST /v1/solve` |
| `charts()` | `GET /v1/charts` (no key) |
| `demo({ preset?, detail? })` | `GET /v1/demo` (no key) |
| `status()` | `GET /v1/status` (no key) |
| `account()` | `GET /v1/account` |
| `rotateKey({ useNewKey? })` | `POST /v1/account/rotate` (the client switches to the new key) |
| `rollWebhookSecret()` | `POST /v1/account/webhook-secret` |
| `batches.create({ requests, webhook_url?, metadata? })` | `POST /v1/batches` |
| `batches.get(id)`, `batches.list()`, `batches.cancel(id)` | `GET /v1/batches/{id}`, `GET /v1/batches`, `POST /v1/batches/{id}/cancel` |
| `batches.results(id)` | every page of `GET /v1/batches/{id}/results`, as an async iterator |
| `batches.resultsPage(id, { offset, limit })` | one page |
| `batches.wait(id, { poll?, timeout? })` | polls every 2 seconds until completion or cancellation. During quota waits the interval doubles up to 60 seconds or the daily reset. Set `poll` for a fixed interval |

Every method takes a last `{ signal?, timeout?, maxRetries? }` argument.

## Batches

```ts
const batch = await client.batches.create({
  requests: ['Jh9s4d', 'As7c2d', 'KhQh5s'].map((board) => ({
    board, pot_bb: 5.5, stack_bb: 97.5, ranges: { oop: '22+', ip: '22+' }, detail: 'summary' as const,
  })),
  metadata: { study: 'single-raised pots' },
});
await client.batches.wait(batch.id, { timeout: 600 });
for await (const item of client.batches.results(batch.id)) {
  if (item.status === 'done') console.log(item.index, item.response.actions);
  else if (item.status === 'failed') console.log(item.index, item.error.code);
}
```

## Webhooks

```ts
import { verifyWebhook, WebhookVerificationError } from 'anongto';

const raw = await request.text(); // the raw body, before parsing
const event = await verifyWebhook(raw, request.headers.get('AnonGTO-Signature'), secret, 300);
if (event.type === 'batch.completed') console.log(event.data.batch.id);
```

`secret` is `(await client.account()).webhook_secret`. It throws `WebhookVerificationError` on a bad signature, a malformed header, or a timestamp more than `toleranceSec` (default 300, 0 to skip) from now. `signWebhook(body, secret)` makes a valid header for your tests.

## Errors and retries

| Class | Status | Codes |
|---|---|---|
| `AuthenticationError` | 401 | `unauthorized`; `missing_api_key` (thrown before sending) |
| `PermissionDeniedError` | 403 | `forbidden`, `not_in_plan` |
| `NotFoundError` | 404 | `not_found` |
| `InvalidRequestError` | 400, 413, 422 | `invalid_range`, `unknown_field`, `line_not_in_tree`, `flop_not_stored`, ... |
| `RateLimitError` | 429 | `rate_limited`, `quota_exceeded`, `too_many_batches`; `.retryAfter`, `.quotaExceeded`, `.rateLimited` |
| `ServiceUnavailableError` | 503, 504 | `busy`, `timeout`, `not_ready`; `.retryAfter` |
| `InternalServerError` | 500, other | `internal` |
| `APIConnectionError`, `APITimeoutError` | none | no answer in time |

All extend `AnonGTOError` with `.status`, `.code` (typed as the `ErrorCode` union), `.message` (the API's message), `.headers`, `.requestId` and `.body`.

The client retries (`maxRetries: 2` by default) only on 429 `rate_limited` (after `Retry-After`), 503 `busy` and 504. It never retries `quota_exceeded`.

## Options

`new AnonGTO({ apiKey, baseURL = 'https://api.anongto.com', timeout = 60000, maxRetries = 2, maxRetryWait = 60, fetch, defaultHeaders })`. `ANONGTO_BASE_URL` overrides the base URL where there is a `process.env`.

## Development

```bash
npm install
npm test          # vitest, mocked fetch
npm run typecheck
npm run build     # tsup: dist/index.js (ESM), dist/index.cjs (CJS), .d.ts
```

The API is for study and analysis tools, not for use during play.
