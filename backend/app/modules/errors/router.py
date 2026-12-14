"""錯誤類型與細節的 API（docs/spec/backend.md 7.3、7.6–7.10）。"""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from app.deps import DbConn
from app.modules.errors import service
from app.modules.errors.schemas import (
    ErrorGroup,
    LogEntry,
    RequestListItem,
    RequestOrder,
    RequestTrace,
    TracePick,
    TraceSummary,
)  # fmt: skip
from app.shared.time import TimeWindow

router = APIRouter(tags=["errors"])


def _or_404(fn, *args):
    try:
        return fn(*args)
    except service.NotFound as exc:
        raise HTTPException(404, str(exc)) from exc


@router.get("/error-groups", response_model=list[ErrorGroup], summary="錯誤類型清單")
def error_groups(db: DbConn) -> list[ErrorGroup]:
    return service.list_groups(db)


@router.get("/errors/{group_id}/summary", response_model=TraceSummary | None, summary="統計摘要")
def summary(db: DbConn, group_id: str, window: TimeWindow) -> TraceSummary | None:
    return _or_404(service.summary, db, group_id, window)


@router.get("/errors/{group_id}/trace", response_model=RequestTrace | None, summary="挑出的一筆")
def trace(
    db: DbConn, group_id: str, window: TimeWindow, pick: TracePick = "representative"
) -> RequestTrace | None:
    return _or_404(service.trace, db, group_id, pick, window)


@router.get("/errors/{group_id}/requests", response_model=list[RequestListItem], summary="請求清單")
def requests(
    db: DbConn,
    group_id: str,
    window: TimeWindow,
    order: RequestOrder = "slowest",
    limit: Annotated[int, Query(ge=1, le=5000)] = 10,
) -> list[RequestListItem]:
    return _or_404(service.requests, db, group_id, order, limit, window)


@router.get("/requests/{request_id}", response_model=RequestTrace, summary="指定的一筆請求")
def request_trace(
    db: DbConn, request_id: str, error_group_id: Annotated[str, Query(alias="errorGroupId")]
) -> RequestTrace:
    return _or_404(service.trace_by_request, db, request_id, error_group_id)


@router.get("/errors/{group_id}/logs", response_model=list[LogEntry], summary="最近的 log")
def logs(
    db: DbConn, group_id: str, window: TimeWindow, limit: Annotated[int, Query(ge=1, le=50)] = 5
) -> list[LogEntry]:
    return _or_404(service.logs, db, group_id, limit, window)
