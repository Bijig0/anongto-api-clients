from __future__ import annotations

import json
from typing import Any, Callable, Dict, List

import httpx
import pytest
import respx

import anongto
from anongto import (
    AnonGTOError,
    APIConnectionError,
    AuthenticationError,
    Client,
    InvalidRequestError,
    NotFoundError,
    PermissionDeniedError,
    RateLimitError,
    ServiceUnavailableError,
)

BASE = "https://api.test"
KEY = "agto_testkey0000000000000000000000000"

ANSWER = {
    "id": "slv_1",
    "street": "flop",
    "board": "Jh9s4d",
    "to_act": "oop",
    "pot_bb": 5.5,
    "to_call_bb": 0,
    "ev_bb": 1.3,
    "actions": [{"action": "check", "frequency": 0.6, "ev_bb": 1.2}, {"action": "bet 2.75", "frequency": 0.4, "ev_bb": 1.5}],
    "quota": {"used": 1, "limit": 2000},
}
QUOTA_HEADERS = {"x-quota-limit": "2000", "x-quota-remaining": "1999", "server-timing": "server;dur=5, solve;dur=4"}


def batch(status: str = "queued", **kw: Any) -> Dict[str, Any]:
    b = {
        "id": "bat_0123456789abcdef0123", "object": "batch", "status": status, "total": 2, "done": 0, "failed": 0,
        "pending": 2, "created_at": "2026-11-24T00:00:00.000Z", "started_at": None, "finished_at": None,
        "webhook_url": None, "webhook_status": None, "metadata": None,
    }
    b.update(kw)
    return b


def err(status: int, code: str, message: str = "nope", headers: Dict[str, str] | None = None) -> httpx.Response:
    return httpx.Response(status, json={"error": {"code": code, "message": message}}, headers=headers or {})


@pytest.fixture
def client() -> Client:
    c = Client(api_key=KEY, base_url=BASE, max_retries=2)
    c.sleeps = []  # type: ignore[attr-defined]
    c._sleep = c.sleeps.append  # type: ignore[attr-defined]
    return c


@respx.mock
def test_solve_sends_key_and_body_and_reads_quota(client: Client) -> None:
    route = respx.post(f"{BASE}/v1/solve").mock(return_value=httpx.Response(200, json=ANSWER, headers=QUOTA_HEADERS))
    out = client.solve({"board": "Jh9s4d", "pot_bb": 5.5}, stack_bb=97.5, ranges={"oop": "22+", "ip": "22+"})
    assert out["actions"][1]["action"] == "bet 2.75"
    req = route.calls.last.request
    assert req.headers["authorization"] == f"Bearer {KEY}"
    assert req.headers["user-agent"].startswith("anongto-python/")
    assert "gzip" in req.headers["accept-encoding"]
    assert json.loads(req.content) == {"board": "Jh9s4d", "pot_bb": 5.5, "stack_bb": 97.5, "ranges": {"oop": "22+", "ip": "22+"}}
    assert client.last_quota == anongto.QuotaInfo(limit=2000, remaining=1999, server_timing="server;dur=5, solve;dur=4")


@respx.mock
def test_keywords_override_body(client: Client) -> None:
    route = respx.post(f"{BASE}/v1/solve").mock(return_value=httpx.Response(200, json=ANSWER))
    client.solve({"chart": "6m", "detail": "classes"}, detail="summary")
    assert json.loads(route.calls.last.request.content) == {"chart": "6m", "detail": "summary"}


def test_env_key_and_base_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ANONGTO_API_KEY", "agto_fromenv")
    monkeypatch.setenv("ANONGTO_BASE_URL", "http://127.0.0.1:1/")
    c = Client()
    assert c.api_key == "agto_fromenv" and c.base_url == "http://127.0.0.1:1"


def test_missing_key_raises_before_sending(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ANONGTO_API_KEY", raising=False)
    with respx.mock(assert_all_called=False) as mock:
        route = mock.post(f"{BASE}/v1/solve")
        with pytest.raises(AuthenticationError) as e:
            Client(base_url=BASE).solve(board="Jh9s4d")
        assert e.value.code == "missing_api_key" and not route.called


@respx.mock
def test_public_endpoints_work_without_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ANONGTO_API_KEY", raising=False)
    c = Client(base_url=BASE)
    respx.get(f"{BASE}/v1/charts").mock(return_value=httpx.Response(200, json={"charts": [{"id": "6m"}]}))
    status = {"ok": True, "status": "operational", "parts": {}, "checked_at": "x", "uptime_90d_pct": 100, "days": []}
    respx.get(f"{BASE}/v1/status").mock(return_value=httpx.Response(200, json=status))
    demo = respx.get(f"{BASE}/v1/demo").mock(return_value=httpx.Response(200, json={"preset": "flop-bb"}))
    assert c.charts()["charts"][0]["id"] == "6m"
    assert c.status()["ok"] is True
    c.demo("flop-bb", detail="summary")
    assert demo.calls.last.request.url.params == httpx.QueryParams({"preset": "flop-bb", "detail": "summary"})
    assert "authorization" not in demo.calls.last.request.headers


@pytest.mark.parametrize(
    "status,code,cls",
    [
        (400, "invalid_range", InvalidRequestError),
        (413, "body_too_large", InvalidRequestError),
        (422, "line_not_in_tree", InvalidRequestError),
        (401, "unauthorized", AuthenticationError),
        (403, "not_in_plan", PermissionDeniedError),
        (404, "not_found", NotFoundError),
        (500, "internal", anongto.InternalServerError),
        (503, "not_ready", ServiceUnavailableError),
    ],
)
@respx.mock
def test_error_classes(client: Client, status: int, code: str, cls: type) -> None:
    respx.post(f"{BASE}/v1/solve").mock(return_value=err(status, code, "how to fix it", {"x-request-id": "req_1"}))
    with pytest.raises(cls) as e:
        client.solve(board="x")
    assert isinstance(e.value, AnonGTOError)
    assert (e.value.status, e.value.code, e.value.message, e.value.request_id) == (status, code, "how to fix it", "req_1")
    assert client.sleeps == []  # type: ignore[attr-defined]


@respx.mock
def test_retries_rate_limited_honouring_retry_after(client: Client) -> None:
    route = respx.post(f"{BASE}/v1/solve").mock(
        side_effect=[err(429, "rate_limited", headers={"retry-after": "3"}), httpx.Response(200, json=ANSWER)]
    )
    assert client.solve(board="x")["id"] == "slv_1"
    assert route.call_count == 2 and client.sleeps == [3.0]  # type: ignore[attr-defined]


@respx.mock
def test_never_retries_quota_exceeded(client: Client) -> None:
    route = respx.post(f"{BASE}/v1/solve").mock(
        return_value=err(429, "quota_exceeded", "daily quota used", {"x-quota-limit": "100", "x-quota-remaining": "0"})
    )
    with pytest.raises(RateLimitError) as e:
        client.solve(board="x")
    assert e.value.quota_exceeded and not e.value.rate_limited
    assert route.call_count == 1
    assert client.last_quota is not None and client.last_quota.remaining == 0


@respx.mock
def test_retries_busy_and_504_then_gives_up(client: Client) -> None:
    route = respx.post(f"{BASE}/v1/solve").mock(
        side_effect=[err(503, "busy", headers={"retry-after": "1"}), err(504, "timeout"), err(504, "timeout")]
    )
    with pytest.raises(ServiceUnavailableError) as e:
        client.solve(board="x")
    assert e.value.status == 504 and route.call_count == 3  # 1 + max_retries
    assert client.sleeps[0] == 1.0 and len(client.sleeps) == 2  # type: ignore[attr-defined]


@respx.mock
def test_does_not_retry_not_ready_or_long_retry_after(client: Client) -> None:
    route = respx.post(f"{BASE}/v1/solve").mock(return_value=err(503, "not_ready", headers={"retry-after": "60"}))
    with pytest.raises(ServiceUnavailableError):
        client.solve(board="x")
    assert route.call_count == 1
    route2 = respx.get(f"{BASE}/v1/account").mock(return_value=err(429, "rate_limited", headers={"retry-after": "3600"}))
    with pytest.raises(RateLimitError) as e:
        client.account()
    assert route2.call_count == 1 and e.value.retry_after == 3600


@respx.mock
def test_max_retries_zero() -> None:
    c = Client(api_key=KEY, base_url=BASE, max_retries=0)
    route = respx.post(f"{BASE}/v1/solve").mock(return_value=err(504, "timeout"))
    with pytest.raises(ServiceUnavailableError):
        c.solve(board="x")
    assert route.call_count == 1


@respx.mock
def test_connection_error(client: Client) -> None:
    respx.get(f"{BASE}/v1/account").mock(side_effect=httpx.ConnectError("refused"))
    with pytest.raises(APIConnectionError):
        client.account()
    respx.get(f"{BASE}/v1/status").mock(side_effect=httpx.ReadTimeout("slow"))
    with pytest.raises(anongto.APITimeoutError):
        client.status()


@respx.mock
def test_account_rotate_and_secret(client: Client) -> None:
    respx.get(f"{BASE}/v1/account").mock(return_value=httpx.Response(200, json={"key": {"tier": "builder"}, "webhook_secret": "whsec"}))
    respx.post(f"{BASE}/v1/account/rotate").mock(
        return_value=httpx.Response(200, json={"key": "agto_new", "prefix": "agto_new", "previous_key_stops_at": "t"})
    )
    respx.post(f"{BASE}/v1/account/webhook-secret").mock(return_value=httpx.Response(200, json={"webhook_secret": "s2"}))
    assert client.account()["key"]["tier"] == "builder"
    assert client.rotate_key()["key"] == "agto_new"
    assert client.api_key == "agto_new"
    secret_route = respx.routes[-1]
    assert client.roll_webhook_secret()["webhook_secret"] == "s2"
    assert secret_route.calls.last.request.headers["authorization"] == "Bearer agto_new"


@respx.mock
def test_batch_lifecycle(client: Client) -> None:
    create = respx.post(f"{BASE}/v1/batches").mock(return_value=httpx.Response(202, json=batch()))
    bid = "bat_0123456789abcdef0123"
    respx.get(f"{BASE}/v1/batches").mock(return_value=httpx.Response(200, json={"batches": [batch()]}))
    respx.post(f"{BASE}/v1/batches/{bid}/cancel").mock(return_value=httpx.Response(200, json=batch("cancelled")))
    b = client.create_batch([{"board": "Jh9s4d"}, {"board": "As7c2d"}], webhook_url="https://example.com/hook", metadata={"a": 1})
    assert b["status"] == "queued"
    assert json.loads(create.calls.last.request.content) == {
        "requests": [{"board": "Jh9s4d"}, {"board": "As7c2d"}], "webhook_url": "https://example.com/hook", "metadata": {"a": 1}
    }
    assert client.list_batches()[0]["id"] == bid
    assert client.cancel_batch(bid)["status"] == "cancelled"
    with pytest.raises(ValueError):
        client.get_batch("../account")


@respx.mock
def test_wait_for_batch_polls(client: Client) -> None:
    bid = "bat_0123456789abcdef0123"
    route = respx.get(f"{BASE}/v1/batches/{bid}").mock(
        side_effect=[httpx.Response(200, json=batch("queued")), httpx.Response(200, json=batch("running")),
                     httpx.Response(200, json=batch("completed", done=2, pending=0))]
    )
    out = client.wait_for_batch(bid, poll=0.5)
    assert out["status"] == "completed" and route.call_count == 3
    assert client.sleeps == [0.5, 0.5]  # type: ignore[attr-defined]


@respx.mock
def test_quota_backoff(client: Client, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("anongto._client.time.time", lambda: 3600)
    bid = "bat_0123456789abcdef0123"
    statuses = ["waiting_for_quota"] * 7 + ["running", "waiting_for_quota", "completed"]
    respx.get(f"{BASE}/v1/batches/{bid}").mock(side_effect=[httpx.Response(200, json=batch(s)) for s in statuses])
    client.wait_for_batch(bid)
    assert client.sleeps == [2, 4, 8, 16, 32, 60, 60, 2, 2]  # type: ignore[attr-defined]


@respx.mock
def test_wait_for_batch_timeout() -> None:
    c = Client(api_key=KEY, base_url=BASE)
    bid = "bat_0123456789abcdef0123"
    respx.get(f"{BASE}/v1/batches/{bid}").mock(return_value=httpx.Response(200, json=batch("waiting_for_quota")))
    with pytest.raises(TimeoutError):
        c.wait_for_batch(bid, poll=0.01, timeout=0.05)


@respx.mock
def test_batch_results_pages(client: Client) -> None:
    bid = "bat_0123456789abcdef0123"
    calls: List[Dict[str, str]] = []

    def page(request: httpx.Request) -> httpx.Response:
        q = dict(request.url.params)
        calls.append(q)
        off = int(q["offset"])
        items = [{"index": i, "status": "done", "http_status": 200, "response": ANSWER} for i in range(off, min(off + 2, 5))]
        nxt = off + len(items) if off + len(items) < 5 else None
        return httpx.Response(200, json={"batch": batch("completed"), "results": items, "next_offset": nxt})

    respx.get(f"{BASE}/v1/batches/{bid}/results").mock(side_effect=page)
    out = list(client.batch_results(bid, page_size=2))
    assert [r["index"] for r in out] == [0, 1, 2, 3, 4]
    assert [c["offset"] for c in calls] == ["0", "2", "4"] and calls[0]["limit"] == "2"


@respx.mock
def test_page_size_capped_at_500(client: Client) -> None:
    bid = "bat_0123456789abcdef0123"
    route = respx.get(f"{BASE}/v1/batches/{bid}/results").mock(
        return_value=httpx.Response(200, json={"batch": batch(), "results": [], "next_offset": None})
    )
    assert list(client.batch_results(bid, page_size=10_000)) == []
    assert route.calls.last.request.url.params["limit"] == "500"


def test_context_manager_closes() -> None:
    with Client(api_key=KEY, base_url=BASE) as c:
        http = c._http
    assert http.is_closed


def test_own_http_client_not_closed() -> None:
    http = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=ANSWER)))
    with Client(api_key=KEY, base_url=BASE, http_client=http) as c:
        assert c.solve(board="x")["id"] == "slv_1"
    assert not http.is_closed
