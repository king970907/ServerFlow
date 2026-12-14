"""收集程式的 SQL：讀 span、心跳、節點；寫時間桶、錯誤類型、gap、執行紀錄。"""

import sqlite3

from app.collector.buckets import BucketStats
from app.collector.rules import Span

# 請求可能跨過時間桶的結尾（例如 14:04:59 開始、花 3 秒），多讀 1 分鐘
_REQUEST_TAIL = "+1 minute"


def spans_in(conn: sqlite3.Connection, start: str, end: str) -> list[Span]:
    rows = conn.execute(
        """
        SELECT request_id, span_id, parent_span_id, node_id, started_at, duration_ms,
               status_code, error_code, kind, message, peer_node_id
        FROM spans
        WHERE started_at >= ? AND started_at < strftime('%Y-%m-%dT%H:%M:%fZ', ?, ?)
        """,
        (start, end, _REQUEST_TAIL),
    ).fetchall()
    return [Span(*row) for row in rows]


def nodes(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    return conn.execute("SELECT id, service, kind FROM nodes ORDER BY id").fetchall()


def services_with_heartbeat(conn: sqlite3.Connection, start: str, end: str) -> set[str]:
    rows = conn.execute(
        "SELECT DISTINCT service FROM heartbeats WHERE beat_at >= ? AND beat_at < ?", (start, end)
    ).fetchall()
    return {row["service"] for row in rows}


def all_services(conn: sqlite3.Connection) -> list[str]:
    return [row["name"] for row in conn.execute("SELECT name FROM services ORDER BY name")]


def last_collected_bucket(conn: sqlite3.Connection) -> str | None:
    return conn.execute("SELECT MAX(bucket_start) FROM collector_runs").fetchone()[0]


def replace_bucket(
    conn: sqlite3.Connection,
    start: str,
    end: str,
    stats: BucketStats,
    skip_nodes: set[str],
    gaps: list[tuple[str, str, str | None, str]],
    ran_at: str,
    is_backfill: bool,
) -> None:
    """以時間桶為單位整個取代（data-model 4.3）：先刪掉這個時間桶的舊資料，再寫入新的。"""
    conn.executemany(
        """
        INSERT OR IGNORE INTO error_groups (id, location_type, node_id, caller_id, callee_id,
          message, error_code, status_code, kind, category, path)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (g.id, g.location_type, g.node_id, g.caller_id, g.callee_id, g.message,
             g.error_code, g.status_code, g.kind, g.category, g.path)
            for g in stats.groups.values()
        ],
    )  # fmt: skip
    conn.execute("DELETE FROM node_metric_buckets WHERE start = ?", (start,))
    conn.execute("DELETE FROM error_count_buckets WHERE start = ?", (start,))
    conn.execute(
        "DELETE FROM error_occurrences WHERE occurred_at >= ? AND occurred_at < ?", (start, end)
    )
    conn.execute('DELETE FROM data_gaps WHERE "from" < ? AND "to" > ?', (end, start))

    conn.executemany(
        "INSERT INTO node_metric_buckets (node_id, start, requests, errors, p95_ms)"
        " VALUES (?, ?, ?, ?, ?)",
        [
            (node_id, start, *metric)
            for node_id, metric in stats.node_metrics.items()
            if node_id not in skip_nodes  # 斷線的服務：沒有資料，不是 0
        ],
    )
    conn.executemany(
        "INSERT INTO error_count_buckets (error_group_id, start, count) VALUES (?, ?, ?)",
        [(gid, start, count) for gid, count in stats.counts.items()],
    )
    conn.executemany(
        "INSERT OR REPLACE INTO error_occurrences (error_group_id, request_id, occurred_at)"
        " VALUES (?, ?, ?)",
        stats.occurrences,
    )
    conn.executemany(
        'INSERT INTO data_gaps ("from", "to", service, reason) VALUES (?, ?, ?, ?)', gaps
    )
    conn.execute(
        "INSERT INTO collector_runs (ran_at, bucket_start, is_backfill) VALUES (?, ?, ?)",
        (ran_at, start, int(is_backfill)),
    )


def delete_before(conn: sqlite3.Connection, cutoff: str) -> None:
    """只保留最近 24 小時：刪掉比 cutoff 早的資料。"""
    for table, column in [
        ("spans", "started_at"),
        ("heartbeats", "beat_at"),
        ("node_metric_buckets", "start"),
        ("error_count_buckets", "start"),
        ("error_occurrences", "occurred_at"),
        ("collector_runs", "bucket_start"),
    ]:
        conn.execute(
            f"DELETE FROM {table} WHERE {column} < ?", (cutoff,)
        )  # 表名與欄位是寫死的，不是外部輸入
    conn.execute('DELETE FROM data_gaps WHERE "to" <= ?', (cutoff,))
