"""
收集流程（docs/spec/backend.md 第 5 章）：
每 5 分鐘處理剛結束的時間桶；發現漏跑時，先處理剛結束的，再補收漏掉的。
"""

import sqlite3
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any

from app.collector import repository as repo
from app.collector.buckets import compute
from app.collector.rules import Span
from app.db import transaction

BUCKET = timedelta(minutes=5)
RETENTION = timedelta(hours=24)


def _iso(at: datetime) -> str:
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{at.microsecond // 1000:03d}Z"


def _parse(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _group_requests(spans: list[Span], start: str, end: str) -> dict[str, list[Span]]:
    """依 request_id 分組，只留入口 span 在這個時間桶內開始的請求（請求歸屬入口的開始時間）。"""
    requests: dict[str, list[Span]] = defaultdict(list)
    for s in spans:
        requests[s.request_id].append(s)
    return {
        rid: rows
        for rid, rows in requests.items()
        if any(r.parent_span_id is None and start <= r.started_at < end for r in rows)
    }


def collect_bucket(
    conn: sqlite3.Connection, bucket_start: datetime, ran_at: datetime, is_backfill: bool
) -> dict[str, Any]:
    """處理一個時間桶：判定錯誤、算統計、偵測 gap、整個取代寫入；回傳 CollectionResult。"""
    start, end = _iso(bucket_start), _iso(bucket_start + BUCKET)
    spans = repo.spans_in(conn, start, end)
    requests = _group_requests(spans, start, end)
    node_rows = repo.nodes(conn)
    stats = compute(requests, [n["id"] for n in node_rows], {n["id"]: n["kind"] for n in node_rows})

    # 來源斷線：這個時間桶完全沒有心跳的服務（R5.3、spec 5.3）
    alive = repo.services_with_heartbeat(conn, start, end)
    offline = [s for s in repo.all_services(conn) if s not in alive]
    gaps: list[tuple[str, str, str | None, str]] = [
        (start, end, service, "source_offline") for service in offline
    ]
    # 收集程式斷線：補收時，最早一筆 log 之前的時間就是遺失的部分
    if is_backfill:
        roots = [s.started_at for rows in requests.values() for s in rows if not s.parent_span_id]
        lost_until = min(roots)[:16] + ":00.000Z" if roots else end  # 對齊到分鐘
        if lost_until > start:
            gaps.append((start, lost_until, None, "collector_offline"))

    skip_nodes = {n["id"] for n in node_rows if n["service"] in offline}
    with transaction(conn):
        repo.replace_bucket(conn, start, end, stats, skip_nodes, gaps, _iso(ran_at), is_backfill)

    return {
        "collectedAt": _iso(ran_at),
        "isBackfill": is_backfill,
        "bucketMinutes": 5,
        "from": start,
        "to": end,
        "nodeMetrics": [
            {"nodeId": nid, "start": start, "requests": r, "errors": e, "p95Ms": p}
            for nid, (r, e, p) in stats.node_metrics.items()
            if nid not in skip_nodes
        ],
        "errorCounts": [
            {"errorGroupId": gid, "start": start, "count": c} for gid, c in stats.counts.items()
        ],
        "gaps": [{"from": f, "to": t, "service": s, "reason": r} for f, t, s, r in gaps],
    }


def collect_due(
    conn: sqlite3.Connection, boundary: datetime, ran_at: datetime | None = None
) -> list[dict[str, Any]]:
    """
    在 boundary（例如 15:30）收集：處理剛結束的 15:25–15:30。
    如果上次只處理到更早的時間桶（收集程式斷線過），先處理剛結束的，再補收中間漏掉的。
    """
    ran_at = ran_at or boundary + timedelta(seconds=8)
    latest = boundary - BUCKET
    last = repo.last_collected_bucket(conn)
    if last and _parse(last) >= latest:
        return []  # 已經處理過

    results = [collect_bucket(conn, latest, ran_at, is_backfill=False)]
    if last:
        missed = _parse(last) + BUCKET
        while missed < latest:
            results.append(collect_bucket(conn, missed, ran_at, is_backfill=True))
            missed += BUCKET

    with transaction(conn):
        repo.delete_before(conn, _iso(boundary - RETENTION))
    return results
