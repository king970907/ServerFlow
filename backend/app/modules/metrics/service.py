import sqlite3
from datetime import UTC, datetime, timedelta

from app.modules.metrics import repository as repo
from app.modules.metrics.schemas import DataGap, ErrorCountBucket, MetricsDataset, NodeMetricBucket
from app.shared.time import iso


def now_boundary(conn: sqlite3.Connection) -> datetime:
    """「現在」= 最新一個已經收集的時間桶的結束時間（rules R5.1）。"""
    latest = repo.latest_bucket(conn)
    if latest:
        return datetime.fromisoformat(latest.replace("Z", "+00:00")) + timedelta(minutes=5)
    seconds = int(datetime.now(UTC).timestamp()) // 300 * 300
    return datetime.fromtimestamp(seconds, UTC)


def get_metrics(conn: sqlite3.Connection, start: str | None, end: str | None) -> MetricsDataset:
    if not (start and end):
        now = now_boundary(conn)
        start, end = iso(now - timedelta(hours=24)), iso(now)
    return MetricsDataset(
        bucket_minutes=5,
        from_=start,
        to=end,
        node_metrics=[NodeMetricBucket(**dict(r)) for r in repo.node_metrics(conn, start, end)],
        error_counts=[ErrorCountBucket(**dict(r)) for r in repo.error_counts(conn, start, end)],
        gaps=[
            DataGap(from_=r["from"], to=r["to"], service=r["service"], reason=r["reason"])
            for r in repo.gaps(conn, start, end)
        ],
    )
