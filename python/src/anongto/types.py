"""Request and response shapes, as TypedDicts (the client returns plain dicts of these shapes)."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional, TypedDict, Union

Detail = Literal["summary", "classes", "combos"]
Street = Literal["preflop", "flop", "turn", "river"]
BatchStatus = Literal["queued", "running", "waiting_for_quota", "completed", "cancelled"]
Board = Union[str, List[str]]
Range = Union[str, List[float]]

ErrorCode = Literal[
    "invalid_request", "invalid_range", "unknown_field", "invalid_json", "unknown_chart", "batch_too_large",
    "invalid_webhook_url", "unauthorized", "forbidden", "not_in_plan", "not_found", "method_not_allowed",
    "body_too_large", "line_not_in_tree", "line_over", "unsolvable", "not_in_chart", "preflop_open", "street_open",
    "flop_not_stored", "rate_limited", "quota_exceeded", "too_many_batches", "busy", "timeout", "not_ready", "internal",
]


# ---- requests -------------------------------------------------------------------------------------------------------
class Ranges(TypedDict):
    oop: Range
    ip: Range


class Rake(TypedDict, total=False):
    pct: float
    cap_bb: float


class _CustomSolveRequired(TypedDict):
    board: Board
    pot_bb: float
    stack_bb: float
    ranges: Ranges


class CustomSolveRequest(_CustomSolveRequired, total=False):
    """Custom ranges: your own ranges, pot, stack and sizes for one postflop street."""

    bet_sizes: List[Union[str, float]]
    raise_sizes: List[str]
    line: List[str]
    detail: Detail
    rake: Rake


class _ChartSolveRequired(TypedDict):
    chart: str


class ChartSolveRequest(_ChartSolveRequired, total=False):
    """Chart mode: one of our preflop charts and the actions so far."""

    preflop: List[str]
    board: Board
    flop: List[str]
    turn: List[str]
    river: List[str]
    detail: Detail


SolveRequest = Union[CustomSolveRequest, ChartSolveRequest]


# ---- solve answer ---------------------------------------------------------------------------------------------------
class Action(TypedDict):
    action: str
    frequency: float
    ev_bb: Optional[float]


class Hand(TypedDict, total=False):
    combos: int
    weight: float
    ev_bb: Optional[float]
    strategy: Dict[str, float]


class Quota(TypedDict, total=False):
    used: int
    limit: int
    total_used: int
    total_limit: int


class Timing(TypedDict, total=False):
    server_ms: int
    solve_ms: int
    server: str


class Positions(TypedDict):
    oop: str
    ip: str


class SolveResponse(TypedDict, total=False):
    id: str
    street: Street
    board: str
    to_act: str
    pot_bb: float
    to_call_bb: float
    ev_bb: Optional[float]
    actions: List[Action]
    hands: Dict[str, Hand]
    accuracy_pct_pot: Optional[float]
    solve_ms: int
    stopped_by: Literal["accuracy", "time"]
    quota: Quota
    timing: Timing
    # chart mode only
    mode: Literal["chart"]
    chart: str
    preflop: List[str]
    positions: Positions
    source: Literal["chart", "flop_db", "solver"]
    notes: List[str]


# ---- charts, demo, status -------------------------------------------------------------------------------------------
class Chart(TypedDict, total=False):
    id: str
    table: str
    depth_bb: float
    rake: str
    open: str
    seats: List[str]
    flop_lines: List[str]


class ChartsResponse(TypedDict, total=False):
    charts: List[Chart]
    built_at: str


class StatusDay(TypedDict):
    day: str
    checks: int
    uptime_pct: float


class StatusResponse(TypedDict):
    ok: bool
    status: Literal["operational", "degraded"]
    parts: Dict[str, bool]
    checked_at: str
    uptime_90d_pct: Optional[float]
    days: List[StatusDay]


# ---- account --------------------------------------------------------------------------------------------------------
class AccountKey(TypedDict):
    name: str
    prefix: str
    tier: str
    tier_label: str
    source: str
    email: Optional[str]
    created_at: str
    expires_at: Optional[str]


class AccountLimits(TypedDict):
    per_day: int
    per_min: int
    concurrency: int
    batch_max_items: int
    webhooks: bool
    total_cap: Optional[int]


class UsageToday(TypedDict):
    used: int
    limit: int
    resets_at: str


class UsageTotal(TypedDict):
    used: int
    limit: int


class UsageDay(TypedDict):
    day: str
    total: int
    by_street: Dict[str, int]


class _Usage(TypedDict):
    today: UsageToday
    days: List[UsageDay]


class Usage(_Usage, total=False):
    total: UsageTotal


class Billing(TypedDict):
    managed: bool


class AccountResponse(TypedDict):
    key: AccountKey
    limits: AccountLimits
    usage: Usage
    billing: Billing
    webhook_secret: Optional[str]


class RotateKeyResponse(TypedDict):
    key: str
    prefix: str
    previous_key_stops_at: str


class WebhookSecretResponse(TypedDict):
    webhook_secret: str


# ---- batches --------------------------------------------------------------------------------------------------------
class Batch(TypedDict):
    id: str
    object: Literal["batch"]
    status: BatchStatus
    total: int
    done: int
    failed: int
    pending: int
    created_at: str
    started_at: Optional[str]
    finished_at: Optional[str]
    webhook_url: Optional[str]
    webhook_status: Optional[str]
    metadata: Optional[Dict[str, Any]]


class BatchList(TypedDict):
    batches: List[Batch]


class ErrorBody(TypedDict):
    code: str
    message: str


class _BatchResult(TypedDict):
    index: int
    status: Literal["queued", "done", "failed", "cancelled"]
    http_status: Optional[int]


class BatchResult(_BatchResult, total=False):
    response: SolveResponse
    error: ErrorBody


class BatchResultsPage(TypedDict):
    batch: Batch
    results: List[BatchResult]
    next_offset: Optional[int]


# ---- webhooks -------------------------------------------------------------------------------------------------------
class WebhookEventData(TypedDict):
    batch: Batch


class WebhookEvent(TypedDict):
    type: Literal["batch.completed", "batch.cancelled"]
    created_at: str
    data: WebhookEventData


# Strict v1 starter types. The provider validates poker semantics.
class StrictTable(TypedDict):
    seats: int
    stack_bb: float
    rake: Optional[Rake]


class _Pre(TypedDict):
    seat: str
    type: Literal["check", "call", "fold", "all_in"]


class _Raise(TypedDict):
    seat: str
    type: Literal["raise"]
    to_bb: float


class _Post(TypedDict):
    type: Literal["check", "call", "fold", "all_in"]


class _Price(TypedDict):
    type: Literal["bet", "raise"]
    to_bb: float


class _Flop(TypedDict):
    cards: List[str]
    actions: List[Union[_Post, _Price]]


class _SingleCard(TypedDict):
    card: str
    actions: List[Union[_Post, _Price]]


class _Deal(TypedDict):
    preflop: List[Union[_Pre, _Raise]]


class StrictStreets(_Deal, total=False):
    flop: _Flop
    turn: _SingleCard
    river: _SingleCard


class _Include(TypedDict, total=False):
    hand_classes: bool
    combos: bool
    hole_cards: List[str]


class _Options(TypedDict, total=False):
    include: _Include


class StrictHandRequest(_Options):
    table: StrictTable
    streets: StrictStreets


class _TextRange(TypedDict):
    text: str


class _Player(TypedDict):
    seat: str
    stack_bb: float
    range: _TextRange


class _PlayerInputs(_Options):
    players: List[_Player]
    board: List[str]
    pot_bb: float


class StrictRangesRequest(_PlayerInputs, total=False):
    actions: List[Union[_Post, _Price]]


StrictSolveRequest = Union[StrictHandRequest, StrictRangesRequest]


class _Decision(TypedDict):
    label: str
    type: Literal["fold", "check", "call", "bet", "raise", "all_in"]
    frequency: float


class StrictDecision(_Decision, total=False):
    to_bb: float
    ev_bb: Optional[float]


class _StrictAnswer(TypedDict):
    id: str
    street: Street
    to_act: str
    pot_bb: float
    to_call_bb: float
    actions: List[StrictDecision]


class StrictSolveResponse(_StrictAnswer, total=False):
    board: List[str]
