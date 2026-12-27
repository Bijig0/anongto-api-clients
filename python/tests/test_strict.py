import json
from typing import List

import httpx
import pytest

from anongto import Client
from anongto.types import StrictSolveRequest

EXAMPLES: List[StrictSolveRequest] = [
    {"table": {"seats": 2, "stack_bb": 40, "rake": None},
     "streets": {"preflop": [{"seat": "SB", "type": "raise", "to_bb": 2}]}},
    {"board": ["Jh", "9s", "4d"], "pot_bb": 5.5, "players": [
        {"seat": "BB", "stack_bb": 97.5, "range": {"text": "22-99, A2s+"}},
        {"seat": "BTN", "stack_bb": 97.5, "range": {"text": "22+, A2s+, KTo+"}},
    ]},
]


@pytest.mark.parametrize("body", EXAMPLES)
def test_strict_payload(body: StrictSolveRequest) -> None:
    def capture(request: httpx.Request) -> httpx.Response:
        assert request.method == "POST"
        assert str(request.url) == "https://fixture.invalid/v1/solve"
        assert json.loads(request.content) == body
        return httpx.Response(200, json={
            "id": "slv_00000000000000000000", "street": "flop", "to_act": "BB",
            "pot_bb": 5.5, "to_call_bb": 0, "actions": [{"type": "check", "label": "Check", "frequency": 1}],
        })
    with httpx.Client(transport=httpx.MockTransport(capture), trust_env=False) as mock:
        client = Client(api_key="test", base_url="https://fixture.invalid", http_client=mock)
        assert client.solve_strict(body)["actions"][0]["label"] == "Check"
