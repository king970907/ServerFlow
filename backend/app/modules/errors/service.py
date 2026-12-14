"""錯誤類型、請求追蹤、請求清單、log（docs/spec/backend.md 7.3、7.6–7.10）。"""

import json
import sqlite3
from datetime import datetime

from app.collector.rules import Span, is_error, is_failed
from app.modules.errors import repository as repo
from app.modules.errors.picks import Req, median, order, pick
from app.modules.errors.schemas import (
    CallLocation,
    ErrorGroup,
    LogEntry,
    NodeLocation,
    PropagationStep,
    RequestListItem,
    RequestTrace,
    TraceSpan,
    TraceSummary,
)  # fmt: skip
from app.shared.time import Window


class NotFound(Exception):
    """找不到錯誤類型或請求；路由會轉成 404。"""


def _to_group(row: sqlite3.Row) -> ErrorGroup:
    location = (
        NodeLocation(type="node", node_id=row["node_id"])
        if row["location_type"] == "node"
        else CallLocation(type="call", caller_id=row["caller_id"], callee_id=row["callee_id"])
    )
    return ErrorGroup(
        id=row["id"],
        location=location,
        message=row["message"],
        error_code=row["error_code"],
        status_code=row["status_code"],
        kind=row["kind"],
        category=row["category"],
        propagation_path=[PropagationStep(**step) for step in json.loads(row["path"])],
    )


def list_groups(conn: sqlite3.Connection) -> list[ErrorGroup]:
    return [_to_group(r) for r in repo.groups(conn)]


def get_group(conn: sqlite3.Connection, group_id: str) -> ErrorGroup:
    row = repo.group(conn, group_id)
    if row is None:
        raise NotFound(f"錯誤類型 {group_id} 不存在")
    return _to_group(row)


def _origin_node(group: ErrorGroup) -> str:
    """錯誤來源那一段的節點（呼叫失敗時是呼叫端）= 傳播路徑的第一步。"""
    return group.propagation_path[0].node_id


def _occurrences(conn, group: ErrorGroup, window: Window) -> list[sqlite3.Row]:
    return repo.occurrences(conn, group.id, _origin_node(group), window.start, window.end)


def summary(conn: sqlite3.Connection, group_id: str, window: Window) -> TraceSummary | None:
    group = get_group(conn, group_id)
    totals = [r["total_ms"] for r in _occurrences(conn, group, window)]
    if not totals:
        return None
    return TraceSummary(
        error_group_id=group_id, from_=window.start, to=window.end, count=len(totals),
        median_ms=median(totals), min_ms=min(totals), max_ms=max(totals),
    )  # fmt: skip


def _ms_between(a: str, b: str) -> int:
    parse = lambda v: datetime.fromisoformat(v.replace("Z", "+00:00"))  # noqa: E731
    return round((parse(b) - parse(a)).total_seconds() * 1000)


def build_trace(rows: list[sqlite3.Row], group: ErrorGroup, how: str | None) -> RequestTrace:
    """把一筆請求的 span 組成瀑布圖：開始時間改成「距離入口幾毫秒」。"""
    entry = next(r for r in rows if r["parent_span_id"] is None)
    origin = _origin_node(group)
    spans = []
    for r in rows:
        span = Span(*(r[k] for k in (
            "request_id", "span_id", "parent_span_id", "node_id", "started_at", "duration_ms",
            "status_code", "error_code", "kind", "message", "peer_node_id")))  # fmt: skip
        spans.append(TraceSpan(
            id=r["span_id"], parent_id=r["parent_span_id"], node_id=r["node_id"],
            start_ms=_ms_between(entry["started_at"], r["started_at"]),
            duration_ms=r["duration_ms"], status_code=r["status_code"], error_code=r["error_code"],
            is_error=is_error(span), is_origin=r["node_id"] == origin and is_failed(span),
        ))  # fmt: skip
    return RequestTrace(
        request_id=entry["request_id"], error_group_id=group.id, pick=how,
        occurred_at=entry["started_at"], total_ms=entry["duration_ms"], spans=spans,
    )  # fmt: skip


def trace(conn: sqlite3.Connection, group_id: str, how: str, window: Window) -> RequestTrace | None:
    group = get_group(conn, group_id)
    rows = _occurrences(conn, group, window)
    if not rows:
        return None
    chosen = pick([Req(r["request_id"], r["occurred_at"], r["total_ms"]) for r in rows], how)
    return build_trace(repo.request_spans(conn, chosen.request_id), group, how)


def trace_by_request(conn: sqlite3.Connection, request_id: str, group_id: str) -> RequestTrace:
    group = get_group(conn, group_id)
    if repo.occurrence(conn, group_id, request_id) is None:
        raise NotFound(f"請求 {request_id} 不屬於錯誤類型 {group_id}")
    return build_trace(repo.request_spans(conn, request_id), group, None)


def requests(
    conn: sqlite3.Connection, group_id: str, how: str, limit: int, window: Window
) -> list[RequestListItem]:
    group = get_group(conn, group_id)
    rows = {r["request_id"]: r for r in _occurrences(conn, group, window)}
    ordered = order([Req(rid, r["occurred_at"], r["total_ms"]) for rid, r in rows.items()], how)
    return [
        RequestListItem(
            request_id=req.request_id, error_group_id=group_id, occurred_at=req.occurred_at,
            duration_ms=req.total_ms, entry_status_code=rows[req.request_id]["entry_status"],
            origin_duration_ms=rows[req.request_id]["origin_ms"],
            status_code=rows[req.request_id]["origin_status"],
            error_code=rows[req.request_id]["origin_code"] or group.error_code,
            message=rows[req.request_id]["origin_message"] or "",
        )
        for req in ordered[:limit]
    ]  # fmt: skip


def logs(conn: sqlite3.Connection, group_id: str, limit: int, window: Window) -> list[LogEntry]:
    """最近的 log（錯誤來源那一段寫的），由新到舊。"""
    group = get_group(conn, group_id)
    origin = _origin_node(group)
    service = repo.node_services(conn).get(origin, "")
    level = "error" if group.kind in ("system", "network") else "warn"
    rows = sorted(_occurrences(conn, group, window), key=lambda r: r["occurred_at"], reverse=True)
    return [
        LogEntry(
            timestamp=r["occurred_at"], request_id=r["request_id"], service=service,
            node_id=origin, level=level, status_code=r["origin_status"],
            error_code=r["origin_code"] or group.error_code, kind=group.kind,
            message=r["origin_message"] or "",
        )
        for r in rows[:limit]
    ]  # fmt: skip
