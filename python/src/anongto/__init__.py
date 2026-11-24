"""AnonGTO Solver API client: GTO poker strategies, from preflop to river, over HTTP.

    from anongto import Client
    client = Client()  # reads ANONGTO_API_KEY
    answer = client.solve(board="Jh9s4d", pot_bb=5.5, stack_bb=97.5,
                          ranges={"oop": "22-99, A2s+, K9s+", "ip": "22+, A2s+, KTo+"})
"""

from . import types, webhooks
from ._client import DEFAULT_BASE_URL, Client, QuotaInfo
from ._errors import (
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
)
from ._version import __version__
from .webhooks import WebhookVerificationError

__all__ = [
    "Client",
    "QuotaInfo",
    "DEFAULT_BASE_URL",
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
    "WebhookVerificationError",
    "types",
    "webhooks",
    "__version__",
]
