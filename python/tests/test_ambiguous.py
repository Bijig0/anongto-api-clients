from typing import Callable

import httpx
import pytest

from anongto import Client, ServiceUnavailableError


@pytest.mark.parametrize("invoke", [
    lambda c: c.create_batch([{"chart": "offline"}]),
    lambda c: c.rotate_key(),
    lambda c: c.roll_webhook_secret(),
])
def test_ambiguous_write_is_not_repeated(invoke: Callable[[Client], object]) -> None:
    attempts = []

    def timeout(request: httpx.Request) -> httpx.Response:
        attempts.append(request.method)
        return httpx.Response(504, json={"error": {"code": "timeout"}})

    with httpx.Client(transport=httpx.MockTransport(timeout)) as mock:
        c = Client(api_key="fixture", base_url="https://fixture.invalid", http_client=mock)
        c._sleep = lambda _: None  # type: ignore[method-assign]
        with pytest.raises(ServiceUnavailableError) as exc:
            invoke(c)
        assert exc.value.status == 504
        assert attempts == ["POST"]


def test_safe_read_still_retries() -> None:
    replies = [httpx.Response(504, json={"error": {"code": "timeout"}}), httpx.Response(200, json={"batches": []})]
    with httpx.Client(transport=httpx.MockTransport(lambda _: replies.pop(0))) as mock:
        c = Client(api_key="fixture", base_url="https://fixture.invalid", http_client=mock)
        c._sleep = lambda _: None  # type: ignore[method-assign]
        assert c.list_batches() == []
        assert not replies
