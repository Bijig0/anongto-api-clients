# anongto (Python)

The Python client for the [AnonGTO Solver API](https://anongto.com/api/): heads-up NLHE strategies and EVs from preflop to river, in under a second. Amounts are in big blinds.

```bash
pip install anongto
```

Python 3.9+, one dependency (`httpx`). Get a key at https://anongto.com/api/ and set it as `ANONGTO_API_KEY`.

## Quick start

Use a server-side environment with `ANONGTO_API_KEY` configured. Each example sends a real request when executed and can use quota. The new typed entry points cover the common table and text-range cases on strict v1. See the [public contract](https://developers.anongto.com/openapi.json) for field constraints. The server selects the chart from the table. Include all preflop actions in order, including folds.

```python
from anongto import Client

with Client() as client:
    answer = client.solve_strict({
        "board": ["Jh", "9s", "4d"],
        "pot_bb": 5.5,
        "players": [
          {"seat": "BB", "stack_bb": 97.5, "range": {"text": "22-99, A2s+"}},
          {"seat": "BTN", "stack_bb": 97.5, "range": {"text": "22+, A2s+, KTo+"}}
        ]
      })
    for action in answer["actions"]:
        print(action["label"], action["frequency"])
```

**Migration.** The old `solve` types and `charts()` method remain available for legacy servers. Strict v1 rejects the old chart and custom-range bodies. Never infer missing seats, action order or folds. Read action names from `label` and pass board cards as an array. The batch helpers and live smoke scripts still target the legacy contract. Keep them out of strict v1 release checks until migrated.

## Methods

| Method | Endpoint |
|---|---|
| `solve_strict(body)` | `POST /v1/solve` (strict v1) |
| `solve(body=None, **fields)` | `POST /v1/solve` |
| `charts()` | Legacy server only |
| `demo(preset=None, detail=None)` | `GET /v1/demo` (no key) |
| `status()` | `GET /v1/status` (no key) |
| `account()` | `GET /v1/account` |
| `rotate_key(use_new_key=True)` | `POST /v1/account/rotate` (the client switches to the new key) |
| `roll_webhook_secret()` | `POST /v1/account/webhook-secret` |
| `create_batch(requests, webhook_url=None, metadata=None)` | `POST /v1/batches` |
| `get_batch(id)`, `list_batches()`, `cancel_batch(id)` | `GET /v1/batches/{id}`, `GET /v1/batches`, `POST /v1/batches/{id}/cancel` |
| `batch_results(id)` | every page of `GET /v1/batches/{id}/results`, as an iterator |
| `wait_for_batch(id, poll=None, timeout=None)` | polls every 2 seconds until completion or cancellation. During quota waits the interval doubles up to 60 seconds or the daily reset. Set `poll` for a fixed interval |

Responses are plain dicts, typed as `TypedDict`s in `anongto.types`.

## Batches on legacy servers

```python
batch = client.create_batch(
    [{"board": b, "pot_bb": 5.5, "stack_bb": 97.5, "ranges": {"oop": "22+", "ip": "22+"}, "detail": "summary"}
     for b in ["Jh9s4d", "As7c2d", "KhQh5s"]],
    metadata={"study": "single-raised pots"},
)
client.wait_for_batch(batch["id"], timeout=600)
for item in client.batch_results(batch["id"]):
    if item["status"] == "done":
        print(item["index"], item["response"]["actions"])
    else:
        print(item["index"], item["error"]["code"])
```

Each item is answered as `POST /v1/solve` would answer it and counts against the daily quota. Pass `webhook_url` (https, public) to be told when it finishes.

## Webhooks

```python
from anongto import webhooks

event = webhooks.verify(raw_body_bytes, request.headers["AnonGTO-Signature"], secret, tolerance=300)
if event["type"] == "batch.completed":
    batch_id = event["data"]["batch"]["id"]
```

`secret` is `client.account()["webhook_secret"]`. `verify` raises `anongto.WebhookVerificationError` on a bad signature, a malformed header or a timestamp outside the tolerance. Verify the raw bytes before parsing them. `webhooks.sign(body, secret)` makes a valid header for your tests.

## Errors and retries

| Class | Status | Codes |
|---|---|---|
| `AuthenticationError` | 401 | `unauthorized` (also raised before sending, code `missing_api_key`, when no key is set) |
| `PermissionDeniedError` | 403 | `forbidden`, `not_in_plan` |
| `NotFoundError` | 404 | `not_found` |
| `InvalidRequestError` | 400, 413, 422 | `invalid_range`, `unknown_field`, `line_not_in_tree`, `flop_not_stored`, ... |
| `RateLimitError` | 429 | `rate_limited`, `quota_exceeded`, `too_many_batches`; has `.retry_after`, `.quota_exceeded` |
| `ServiceUnavailableError` | 503, 504 | `busy`, `timeout`, `not_ready` |
| `InternalServerError` | 500, other | `internal` |
| `APIConnectionError`, `APITimeoutError` | none | no answer arrived |

All are `AnonGTOError`s with `.status`, `.code`, `.message`, `.headers`, `.request_id` and `.body`.

Batch creation, key rotation and webhook secret rotation make one attempt. After an ambiguous timeout, reconcile the existing state before trying again. For reads, solves and batch cancellation, the client retries (`max_retries=2` by default) only on 429 `rate_limited` (after `Retry-After`), 503 `busy` and 504. It never retries `quota_exceeded`: that waits for 00:00 UTC.

```python
from anongto import Client, RateLimitError

try:
    client.solve(...)
except RateLimitError as e:
    if e.quota_exceeded:
        print("out of quota for today:", e.message)
```

## Options

`Client(api_key=None, base_url="https://api.anongto.com", timeout=60.0, max_retries=2, max_retry_wait=60.0, http_client=None)`. `ANONGTO_BASE_URL` overrides the base URL. Use `with Client() as client:` or call `client.close()` when done.

## Tests

```bash
python -m venv .venv && .venv/bin/pip install -e ".[test]"   # Windows: .venv\Scripts\pip
.venv/bin/pytest
```

The API is for study and analysis tools, not for use during play.
