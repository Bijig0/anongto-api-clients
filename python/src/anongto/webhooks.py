"""Batch webhooks: check the ``AnonGTO-Signature`` header before trusting a delivery.

The header is ``t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>``; the secret is your key's
``webhook_secret`` (``client.account()["webhook_secret"]``). Verify the raw bytes as received, before parsing them.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import List, Optional, Tuple, Union, cast

from .types import WebhookEvent

__all__ = ["verify", "sign", "WebhookVerificationError", "SIGNATURE_HEADER"]

SIGNATURE_HEADER = "AnonGTO-Signature"


class WebhookVerificationError(ValueError):
    """The delivery is not signed with this secret, is malformed, or is older than the tolerance."""


def _parse(header: str) -> Tuple[int, List[str]]:
    t: Optional[int] = None
    sigs: List[str] = []
    for part in header.split(","):
        k, sep, v = part.strip().partition("=")
        if not sep:
            continue
        if k == "t":
            try:
                t = int(v)
            except ValueError:
                raise WebhookVerificationError("signature header: t is not a number") from None
        elif k == "v1":
            sigs.append(v.strip().lower())
    if t is None or not sigs:
        raise WebhookVerificationError("signature header: expected t=<unix seconds>,v1=<hex>")
    return t, sigs


def sign(payload: Union[bytes, str], secret: str, timestamp: Optional[int] = None) -> str:
    """The header value AnonGTO would send for this body (for tests of your receiver)."""
    body = payload.encode() if isinstance(payload, str) else payload
    t = int(time.time()) if timestamp is None else int(timestamp)
    mac = hmac.new(secret.encode(), f"{t}.".encode() + body, hashlib.sha256).hexdigest()
    return f"t={t},v1={mac}"


def verify(
    payload: Union[bytes, str],
    header: Optional[str],
    secret: str,
    tolerance: Optional[float] = 300,
) -> WebhookEvent:
    """Check a webhook delivery and return the parsed event.

    Args:
        payload: the raw request body, exactly as received.
        header: the ``AnonGTO-Signature`` header value.
        secret: the key's webhook secret.
        tolerance: the oldest (and most future) timestamp accepted, in seconds; ``None`` or 0 skips the check.

    Raises:
        WebhookVerificationError: when the signature does not match, the header is malformed, or it is too old.
    """
    if not secret:
        raise WebhookVerificationError("no webhook secret")
    if not header:
        raise WebhookVerificationError(f"no {SIGNATURE_HEADER} header")
    body = payload.encode() if isinstance(payload, str) else bytes(payload)
    t, sigs = _parse(header)
    if tolerance and abs(time.time() - t) > tolerance:
        raise WebhookVerificationError(f"signature timestamp outside the tolerance of {tolerance}s")
    want = hmac.new(secret.encode(), f"{t}.".encode() + body, hashlib.sha256).hexdigest()
    if not any(hmac.compare_digest(want, s) for s in sigs):
        raise WebhookVerificationError("signature does not match")
    try:
        event = json.loads(body)
    except ValueError:
        raise WebhookVerificationError("the body is not JSON") from None
    if not isinstance(event, dict) or "type" not in event:
        raise WebhookVerificationError("the body is not a webhook event")
    return cast(WebhookEvent, event)
