# anongto (Python)

The Python client for the [AnonGTO Solver API](https://anongto.com/api/): heads-up NLHE strategies and EVs from preflop to river, in under a second. Amounts are in big blinds.

```bash
pip install anongto
```

Python 3.9+, one dependency (`httpx`). Get a key at https://anongto.com/api/ and set it as `ANONGTO_API_KEY`.

## Quick start

```python
from anongto import Client

client = Client()  # reads ANONGTO_API_KEY; reuse one client (keep-alive, gzip)

# custom ranges: your own ranges, pot, stack and sizes for one postflop street
answer = client.solve(
    board="Jh9s4d",
    pot_bb=5.5,
    stack_bb=97.5,
    ranges={"oop": "22-99, A2s-A9s, K9s+, QTs+", "ip": "22+, A2s+, K2s+, ATo+"},
    bet_sizes=["33%", "75%"],
    line=["check"],          # this street's actions so far, out of position first
    detail="classes",        # "summary" | "classes" (default) | "combos"
)
print(answer["to_act"], "to act, EV", answer["ev_bb"])
for a in answer["actions"]:
    print(f'{a["action"]:>12}  {a["frequency"]:.1%}  EV {a["ev_bb"]}')
print(answer["hands"]["AKs"]["strategy"])
print(client.last_quota)     # QuotaInfo(limit=2000, remaining=1987, ...)

# chart mode: one of our preflop charts and the actions so far
spot = client.solve({
    "chart": "6m-nl500-o2_5-d100",
    "preflop": ["BTN raise 2.5", "BB call"],
    "board": "Jh9s4d2c",
    "flop": ["check", "bet 1.28", "call"],
})
```

Ranges are text (`"AA, AKs, AQs:0.5, 22+, ATs+, 77-99, K9o-KQo, AhKh"`) or 1,326 weights. Actions are `"check"`, `"call"`, `"fold"`, `"allin"`, `"bet 3.25"` (a bet of 3.25 bb), `"raise 11"` (a raise to 11 bb on this street). The full reference is at https://anongto.com/api/docs/.

## Every method

| Method | Endpoint |
|---|---|
| `solve(body=None, **fields)` | `POST /v1/solve` |
| `charts()` | `GET /v1/charts` (no key) |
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

## Batches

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

The client retries (`max_retries=2` by default) only on 429 `rate_limited` (after `Retry-After`), 503 `busy` and 504. It never retries `quota_exceeded`: that waits for 00:00 UTC.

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
