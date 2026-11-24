from __future__ import annotations

import hashlib
import hmac
import json
import time

import pytest

from anongto import WebhookVerificationError, webhooks

SECRET = "whsec_test_0123456789"
EVENT = {
    "type": "batch.completed",
    "created_at": "2026-11-24T00:00:00.000Z",
    "data": {"batch": {"id": "bat_0123456789abcdef0123", "object": "batch", "status": "completed", "total": 2}},
}
BODY = json.dumps(EVENT).encode()


def header(body: bytes = BODY, secret: str = SECRET, t: int | None = None) -> str:
    t = int(time.time()) if t is None else t
    # computed independently of webhooks.sign, as the server does it (commercial.ts signWebhook)
    mac = hmac.new(secret.encode(), f"{t}.{body.decode()}".encode(), hashlib.sha256).hexdigest()
    return f"t={t},v1={mac}"


def test_valid_signature_returns_event() -> None:
    event = webhooks.verify(BODY, header(), SECRET)
    assert event["type"] == "batch.completed" and event["data"]["batch"]["id"].startswith("bat_")


def test_str_payload_and_sign_roundtrip() -> None:
    h = webhooks.sign(BODY.decode(), SECRET, timestamp=1_700_000_000)
    assert h == header(t=1_700_000_000)
    assert webhooks.verify(BODY.decode(), h, SECRET, tolerance=None)["type"] == "batch.completed"


def test_wrong_secret() -> None:
    with pytest.raises(WebhookVerificationError, match="does not match"):
        webhooks.verify(BODY, header(secret="other"), SECRET)


def test_tampered_body() -> None:
    with pytest.raises(WebhookVerificationError):
        webhooks.verify(BODY.replace(b"completed", b"cancelled"), header(), SECRET)


def test_too_old_and_too_new() -> None:
    old = header(t=int(time.time()) - 301)
    with pytest.raises(WebhookVerificationError, match="tolerance"):
        webhooks.verify(BODY, old, SECRET)
    with pytest.raises(WebhookVerificationError, match="tolerance"):
        webhooks.verify(BODY, header(t=int(time.time()) + 3600), SECRET)
    assert webhooks.verify(BODY, old, SECRET, tolerance=600)["type"] == "batch.completed"
    assert webhooks.verify(BODY, old, SECRET, tolerance=0)["type"] == "batch.completed"


@pytest.mark.parametrize("bad", ["", "garbage", "t=abc,v1=00", "t=1700000000", "v1=deadbeef"])
def test_malformed_header(bad: str) -> None:
    with pytest.raises(WebhookVerificationError):
        webhooks.verify(BODY, bad, SECRET, tolerance=None)


def test_one_of_several_v1_matches() -> None:
    good = header()
    t = good.split(",")[0]
    mixed = f"{t},v1={'0' * 64},{good.split(',')[1]}"
    assert webhooks.verify(BODY, mixed, SECRET)["type"] == "batch.completed"


def test_not_json() -> None:
    with pytest.raises(WebhookVerificationError, match="JSON"):
        webhooks.verify(b"not json", header(b"not json"), SECRET)


def test_empty_secret() -> None:
    with pytest.raises(WebhookVerificationError):
        webhooks.verify(BODY, header(), "")
