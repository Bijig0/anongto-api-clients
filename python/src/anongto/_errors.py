"""Typed errors. Every API error body is ``{"error": {"code", "message"}}``; the HTTP status picks the class."""

from __future__ import annotations

from typing import Any, Mapping, Optional

__all__ = [
    "AnonGTOError",
    "APIConnectionError",
    "APITimeoutError",
    "AuthenticationError",
    "PermissionDeniedError",
    "NotFoundError",
    "InvalidRequestError",
    "RateLimitError",
    "ServiceUnavailableError",
    "InternalServerError",
]


class AnonGTOError(Exception):
    """Base class of every error this package raises for an API call.

    Attributes:
        status: the HTTP status (``None`` when no response arrived).
        code: the API's error code, e.g. ``"invalid_range"`` or ``"quota_exceeded"``.
        message: what went wrong and how to fix it, as the API says it.
        request_id: the ``X-Request-Id`` response header when the server sent one.
        headers: the response headers (empty when no response arrived).
        body: the parsed JSON body, when there was one.
    """

    def __init__(
        self,
        message: str,
        *,
        status: Optional[int] = None,
        code: Optional[str] = None,
        headers: Optional[Mapping[str, str]] = None,
        body: Any = None,
    ) -> None:
        super().__init__(f"{code}: {message}" if code else message)
        self.message = message
        self.status = status
        self.code = code
        self.headers: dict[str, str] = {k.lower(): v for k, v in (headers or {}).items()}
        self.body = body
        self.request_id: Optional[str] = self.headers.get("x-request-id")

    def __repr__(self) -> str:
        return f"{type(self).__name__}(status={self.status!r}, code={self.code!r}, message={self.message!r})"


class APIConnectionError(AnonGTOError):
    """The request never got an answer (DNS, refused connection, reset)."""


class APITimeoutError(APIConnectionError):
    """The request took longer than the client's timeout."""


class AuthenticationError(AnonGTOError):
    """401: no key, or an unknown, expired or revoked one (also raised before sending when no key is set)."""


class PermissionDeniedError(AnonGTOError):
    """403: the key may not do this (``forbidden``, ``not_in_plan``)."""


class NotFoundError(AnonGTOError):
    """404: no such batch (for this key) or route."""


class InvalidRequestError(AnonGTOError):
    """400, 413 or 422: the body is wrong, too large, or the spot cannot be answered (the message says why)."""


class RateLimitError(AnonGTOError):
    """429. ``code`` tells the cases apart:

    - ``"rate_limited"``: too fast (per minute, or one solve at a time); retried automatically, honouring ``retry_after``.
    - ``"quota_exceeded"``: the daily quota or the lifetime cap is used; never retried.
    - ``"too_many_batches"``: ten unfinished batches already.
    """

    def __init__(self, message: str, **kw: Any) -> None:
        super().__init__(message, **kw)
        self.retry_after: Optional[float] = _retry_after(self.headers)

    @property
    def quota_exceeded(self) -> bool:
        return self.code == "quota_exceeded"

    @property
    def rate_limited(self) -> bool:
        return self.code == "rate_limited"


class ServiceUnavailableError(AnonGTOError):
    """503 or 504: ``busy``, ``timeout`` or ``not_ready``. ``busy`` and 504 are retried automatically."""

    def __init__(self, message: str, **kw: Any) -> None:
        super().__init__(message, **kw)
        self.retry_after: Optional[float] = _retry_after(self.headers)


class InternalServerError(AnonGTOError):
    """500 or any other unexpected status."""


def _retry_after(headers: Mapping[str, str]) -> Optional[float]:
    raw = headers.get("retry-after")
    if raw is None:
        return None
    try:
        return max(0.0, float(raw))
    except ValueError:
        return None


def error_for(status: int, body: Any, headers: Mapping[str, str]) -> AnonGTOError:
    """The typed error for a non-2xx response."""
    code: Optional[str] = None
    message = f"HTTP {status}"
    if isinstance(body, dict):
        err = body.get("error")
        if isinstance(err, dict):
            code = err.get("code") if isinstance(err.get("code"), str) else None
            message = str(err.get("message") or message)
        elif isinstance(err, str):  # never sent by /v1, kept for safety
            message = err
    cls: type[AnonGTOError]
    if status == 401:
        cls = AuthenticationError
    elif status == 403:
        cls = PermissionDeniedError
    elif status == 404:
        cls = NotFoundError
    elif status in (400, 413, 422):
        cls = InvalidRequestError
    elif status == 429:
        cls = RateLimitError
    elif status in (503, 504):
        cls = ServiceUnavailableError
    else:
        cls = InternalServerError
    return cls(message, status=status, code=code, headers=headers, body=body)
