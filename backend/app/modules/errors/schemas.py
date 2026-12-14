"""data-model 第 2、5 章。"""

from typing import Annotated, Literal

from pydantic import Field

from app.shared.schemas import CamelModel


class NodeLocation(CamelModel):
    type: Literal["node"]
    node_id: str


class CallLocation(CamelModel):
    type: Literal["call"]
    caller_id: str
    callee_id: str


# 依 type 欄位決定是哪一種（discriminated union，像 TypeScript 的 tagged union）
ErrorLocation = Annotated[NodeLocation | CallLocation, Field(discriminator="type")]


class PropagationStep(CamelModel):
    node_id: str
    status_code: int | None
    message: str


class ErrorGroup(CamelModel):
    id: str
    location: ErrorLocation
    message: str
    error_code: str
    status_code: int | None
    kind: Literal["system", "network", "business", "client"]
    category: Literal["database", "cache", "thirdParty", "timeout", "codeError", "uncategorized"]
    propagation_path: list[PropagationStep]


TracePick = Literal["representative", "slowest", "fastest"]
RequestOrder = Literal["slowest", "fastest", "time"]


class TraceSummary(CamelModel):
    error_group_id: str
    from_: str = Field(alias="from")
    to: str
    count: int
    median_ms: int
    min_ms: int
    max_ms: int


class TraceSpan(CamelModel):
    id: str
    parent_id: str | None
    node_id: str
    start_ms: int
    duration_ms: int
    status_code: int | None
    error_code: str | None
    is_error: bool
    is_origin: bool


class RequestTrace(CamelModel):
    request_id: str
    error_group_id: str
    pick: TracePick | None
    occurred_at: str
    total_ms: int
    spans: list[TraceSpan]


class RequestListItem(CamelModel):
    request_id: str
    error_group_id: str
    occurred_at: str
    duration_ms: int
    entry_status_code: int
    origin_duration_ms: int
    status_code: int | None
    error_code: str
    message: str


class LogEntry(CamelModel):
    timestamp: str
    request_id: str
    service: str
    node_id: str
    level: Literal["info", "warn", "error"]
    status_code: int | None
    error_code: str
    kind: Literal["system", "network", "business", "client"]
    message: str
