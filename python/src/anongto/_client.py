"""The synchronous client."""

from __future__ import annotations

import os
import random
import time
from dataclasses import dataclass
from typing import Any, Dict, Iterator, List, Mapping, Optional, Sequence, Union, cast

import httpx

from ._errors import (
    AnonGTOError,
    APIConnectionError,
    APITimeoutError,
    AuthenticationError,
    error_for,
)
from ._version import __version__
from .types import (
    AccountResponse,
    Batch,
    BatchList,
    BatchResult,
    BatchResultsPage,
    ChartsResponse,
    Detail,
    RotateKeyResponse,
    SolveRequest,
    SolveResponse,
    StrictSolveRequest,
    StrictSolveResponse,
    StatusResponse,
    WebhookSecretResponse,
)

DEFAULT_BASE_URL = "https://api.anongto.com"
DEFAULT_TIMEOUT = 60.0
FINISHED = ("completed", "cancelled")


@dataclass(frozen=True)
class QuotaInfo:
    """What the key has left, read from the last response's ``X-Quota-*`` headers."""

    limit: Optional[int]
    remaining: Optional[int]
    total_limit: Optional[int] = None
    total_remaining: Optional[int] = None
    server_timing: Optional[str] = None

    @classmethod
    def from_headers(cls, headers: Mapping[str, str]) -> Optional["QuotaInfo"]:
        def num(name: str) -> Optional[int]:
            v = headers.get(name)
            try:
                return int(v) if v is not None else None
            except ValueError:
                return None

        if headers.get("x-quota-limit") is None and headers.get("x-quota-remaining") is None:
            return None
        return cls(
            limit=num("x-quota-limit"),
            remaining=num("x-quota-remaining"),
            total_limit=num("x-quota-total-limit"),
            total_remaining=num("x-quota-total-remaining"),
            server_timing=headers.get("server-timing"),
        )


class Client:
    """A client for the AnonGTO Solver API.

    One instance keeps one HTTP connection pool (keep-alive, gzip): create it once and reuse it.

    Args:
        api_key: your ``agto_…`` key; defaults to the ``ANONGTO_API_KEY`` environment variable.
            ``charts()``, ``demo()`` and ``status()`` work without one.
        base_url: defaults to ``ANONGTO_BASE_URL`` or ``https://api.anongto.com``.
        timeout: seconds per request (connect + read).
        max_retries: retries on 429 ``rate_limited`` (after ``Retry-After``), 503 ``busy`` and 504; never on
            ``quota_exceeded``.
        max_retry_wait: the longest ``Retry-After`` (seconds) the client will sleep for; a longer one is raised.
        http_client: an ``httpx.Client`` of your own (proxies, transports); the client then does not close it.
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        base_url: Optional[str] = None,
        timeout: float = DEFAULT_TIMEOUT,
        max_retries: int = 2,
        max_retry_wait: float = 60.0,
        http_client: Optional[httpx.Client] = None,
    ) -> None:
        self.api_key = api_key if api_key is not None else os.environ.get("ANONGTO_API_KEY") or None
        self.base_url = (base_url or os.environ.get("ANONGTO_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
        self.timeout = timeout
        self.max_retries = max(0, int(max_retries))
        self.max_retry_wait = max_retry_wait
        self.last_quota: Optional[QuotaInfo] = None
        """Quota from the last response that carried ``X-Quota-*`` headers (solves, and their refusals)."""
        self.last_response: Optional[httpx.Response] = None
        self._owns_http = http_client is None
        self._http = http_client or httpx.Client(timeout=timeout)
        self._sleep = time.sleep  # tests replace it

    # ---- lifecycle ----------------------------------------------------------------------------------------------
    def close(self) -> None:
        if self._owns_http:
            self._http.close()

    def __enter__(self) -> "Client":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()

    def __repr__(self) -> str:
        return f"Client(base_url={self.base_url!r}, api_key={'set' if self.api_key else None})"

    # ---- the endpoints ------------------------------------------------------------------------------------------
    def solve_strict(self, body: StrictSolveRequest) -> StrictSolveResponse:
        """Send a strict v1 hand or custom text ranges. The provider validates the request."""
        return cast(StrictSolveResponse, self._request("POST", "/v1/solve", json=dict(body)))

    def solve(self, body: Optional[Union[SolveRequest, Mapping[str, Any]]] = None, **fields: Any) -> SolveResponse:
        """Legacy transport with the original response type. Use solve_strict for strict v1."""
        payload: Dict[str, Any] = {**(dict(body) if body else {}), **fields}
        return cast(SolveResponse, self._request("POST", "/v1/solve", json=payload))

    def charts(self) -> ChartsResponse:
        """Legacy endpoint. Strict v1 hands select a chart from the table."""
        return cast(ChartsResponse, self._request("GET", "/v1/charts", auth=False))

    def demo(self, preset: Optional[str] = None, detail: Optional[Detail] = None) -> Dict[str, Any]:
        """``GET /v1/demo`` (no key): a saved answer for a fixed spot; without ``preset``, the list of presets."""
        params = {k: v for k, v in (("preset", preset), ("detail", detail)) if v is not None}
        return cast(Dict[str, Any], self._request("GET", "/v1/demo", params=params, auth=False))

    def status(self) -> StatusResponse:
        """``GET /v1/status`` (no key): is every part up, and the uptime of the last 90 days."""
        return cast(StatusResponse, self._request("GET", "/v1/status", auth=False))

    def account(self) -> AccountResponse:
        """``GET /v1/account``: this key's tier, limits, usage by day and street, and webhook secret."""
        return cast(AccountResponse, self._request("GET", "/v1/account"))

    def rotate_key(self, *, use_new_key: bool = True) -> RotateKeyResponse:
        """``POST /v1/account/rotate``: a new key; the old one keeps working until ``previous_key_stops_at``.

        With ``use_new_key`` (the default) this client switches to the new key at once.
        """
        out = cast(RotateKeyResponse, self._request("POST", "/v1/account/rotate"))
        if use_new_key and out.get("key"):
            self.api_key = out["key"]
        return out

    def roll_webhook_secret(self) -> WebhookSecretResponse:
        """``POST /v1/account/webhook-secret``: a new webhook signing secret (the old one stops at once)."""
        return cast(WebhookSecretResponse, self._request("POST", "/v1/account/webhook-secret"))

    # ---- batches ------------------------------------------------------------------------------------------------
    def create_batch(
        self,
        requests: Sequence[Union[SolveRequest, Mapping[str, Any]]],
        webhook_url: Optional[str] = None,
        metadata: Optional[Mapping[str, Any]] = None,
    ) -> Batch:
        """``POST /v1/batches``: many solve bodies answered in the background (202, status ``queued``)."""
        body: Dict[str, Any] = {"requests": [dict(r) for r in requests]}
        if webhook_url is not None:
            body["webhook_url"] = webhook_url
        if metadata is not None:
            body["metadata"] = dict(metadata)
        return cast(Batch, self._request("POST", "/v1/batches", json=body))

    def get_batch(self, batch_id: str) -> Batch:
        """``GET /v1/batches/{id}``: its progress."""
        return cast(Batch, self._request("GET", f"/v1/batches/{_id(batch_id)}"))

    def list_batches(self) -> List[Batch]:
        """``GET /v1/batches``: this key's last 50 batches, newest first."""
        return cast(BatchList, self._request("GET", "/v1/batches"))["batches"]

    def cancel_batch(self, batch_id: str) -> Batch:
        """``POST /v1/batches/{id}/cancel``: items not started yet are dropped."""
        return cast(Batch, self._request("POST", f"/v1/batches/{_id(batch_id)}/cancel"))

    def batch_results_page(self, batch_id: str, offset: int = 0, limit: int = 500) -> BatchResultsPage:
        """``GET /v1/batches/{id}/results``: one page (``limit`` up to 500)."""
        params = {"offset": max(0, int(offset)), "limit": min(500, max(1, int(limit)))}
        return cast(BatchResultsPage, self._request("GET", f"/v1/batches/{_id(batch_id)}/results", params=params))

    def batch_results(self, batch_id: str, *, page_size: int = 500) -> Iterator[BatchResult]:
        """Every result of a batch, in order, fetching page after page.

        Each item is ``{"index", "status", "http_status"}`` plus ``"response"`` (done) or ``"error"`` (failed);
        items not answered yet have status ``"queued"``. Call :meth:`wait_for_batch` first to get them all answered.
        """
        offset: Optional[int] = 0
        while offset is not None:
            page = self.batch_results_page(batch_id, offset, page_size)
            yield from page["results"]
            nxt = page.get("next_offset")
            offset = nxt if isinstance(nxt, int) and nxt > offset else None

    def wait_for_batch(self, batch_id: str, poll: Optional[float] = None, timeout: Optional[float] = None) -> Batch:
        """Poll a batch until it is ``completed`` or ``cancelled``, and return it.

        A batch whose key is out of quota waits (``waiting_for_quota``) until 00:00 UTC; set ``timeout`` (seconds) to
        stop waiting: :class:`TimeoutError` is raised when it passes.
        """
        interval = 2.0 if poll is None else poll
        delay = interval
        deadline = None if timeout is None else time.monotonic() + timeout
        while True:
            batch = self.get_batch(batch_id)
            if batch["status"] in FINISHED:
                return batch
            remaining = float("inf") if deadline is None else deadline - time.monotonic()
            if interval > remaining:
                raise TimeoutError(
                    f"batch {batch_id} still {batch['status']} after {timeout}s ({batch['done']} done of {batch['total']})"
                )
            if poll is None and batch["status"] == "waiting_for_quota":
                # Recheck at the daily reset even if we have reached the longest delay.
                self._sleep(min(delay, remaining, 86400 - time.time() % 86400))
                delay = min(60.0, delay * 2)
            else:
                delay = interval
                self._sleep(interval)

    # ---- the transport ------------------------------------------------------------------------------------------
    def _headers(self, auth: bool) -> Dict[str, str]:
        h = {"Accept": "application/json", "User-Agent": f"anongto-python/{__version__}"}
        if auth:
            if not self.api_key:
                raise AuthenticationError(
                    "no API key: pass Client(api_key=...) or set ANONGTO_API_KEY (get one at https://anongto.com/api/)",
                    code="missing_api_key",
                )
            h["Authorization"] = f"Bearer {self.api_key}"
        elif self.api_key:
            h["Authorization"] = f"Bearer {self.api_key}"
        return h

    def _request(
        self,
        method: str,
        path: str,
        *,
        json: Any = None,
        params: Optional[Mapping[str, Any]] = None,
        auth: bool = True,
    ) -> Any:
        headers = self._headers(auth)
        url = self.base_url + path
        attempt = 0
        while True:
            try:
                kwargs: Dict[str, Any] = {"headers": headers, "params": params, "timeout": self.timeout}
                if json is not None:
                    kwargs["json"] = json
                r = self._http.request(method, url, **kwargs)
            except httpx.TimeoutException as e:
                raise APITimeoutError(f"no answer from {url} within {self.timeout}s") from e
            except httpx.HTTPError as e:
                raise APIConnectionError(f"could not reach {url}: {e}") from e

            self.last_response = r
            quota = QuotaInfo.from_headers(r.headers)
            if quota is not None:
                self.last_quota = quota
            try:
                body = r.json() if r.content else None
            except ValueError:
                body = None

            if r.is_success:
                if body is None and r.content:
                    raise AnonGTOError("the answer was not JSON", status=r.status_code, headers=r.headers)
                return body

            err = error_for(r.status_code, body, r.headers)
            # A gateway error can arrive after a batch or a rotation has already committed.
            # Preserve the existing solve policy. New writes default to a single attempt.
            cancel = path.startswith("/v1/batches/") and path.endswith("/cancel")
            if method != "GET" and path != "/v1/solve" and not cancel:
                raise err
            wait = self._retry_wait(err, attempt)
            if wait is None:
                raise err
            attempt += 1
            self._sleep(wait)

    def _retry_wait(self, err: AnonGTOError, attempt: int) -> Optional[float]:
        """Seconds to wait before retrying, or None to raise now."""
        if attempt >= self.max_retries:
            return None
        retryable = (
            (err.status == 429 and err.code == "rate_limited")
            or (err.status == 503 and err.code == "busy")
            or err.status == 504
        )
        if not retryable:
            return None
        after = getattr(err, "retry_after", None)
        if after is not None:
            return after if after <= self.max_retry_wait else None
        return min(8.0, 0.5 * 2**attempt) * (0.75 + random.random() * 0.5)


def _id(batch_id: str) -> str:
    if not isinstance(batch_id, str) or not batch_id or "/" in batch_id:
        raise ValueError(f"not a batch id: {batch_id!r}")
    return batch_id
