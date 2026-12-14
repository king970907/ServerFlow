import sqlite3

# 每一次錯誤，連同它的入口 span（總耗時、使用者收到的狀態碼）與錯誤來源 span
_OCCURRENCES = """
SELECT o.request_id,
       e.started_at  AS occurred_at,
       e.duration_ms AS total_ms,
       e.status_code AS entry_status,
       s.duration_ms AS origin_ms,
       s.status_code AS origin_status,
       s.error_code  AS origin_code,
       s.message     AS origin_message
FROM error_occurrences o
JOIN spans e ON e.request_id = o.request_id AND e.parent_span_id IS NULL
JOIN spans s ON s.request_id = o.request_id AND s.node_id = ?
WHERE o.error_group_id = ? AND o.occurred_at >= ? AND o.occurred_at < ?
"""


def groups(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    return conn.execute("SELECT * FROM error_groups ORDER BY id").fetchall()


def group(conn: sqlite3.Connection, group_id: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM error_groups WHERE id = ?", (group_id,)).fetchone()


def occurrences(
    conn: sqlite3.Connection, group_id: str, origin_node: str, start: str, end: str
) -> list[sqlite3.Row]:
    return conn.execute(_OCCURRENCES, (origin_node, group_id, start, end)).fetchall()


def occurrence(conn: sqlite3.Connection, group_id: str, request_id: str) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT * FROM error_occurrences WHERE error_group_id = ? AND request_id = ?",
        (group_id, request_id),
    ).fetchone()


def request_spans(conn: sqlite3.Connection, request_id: str) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT * FROM spans WHERE request_id = ? ORDER BY started_at, span_id", (request_id,)
    ).fetchall()


def node_services(conn: sqlite3.Connection) -> dict[str, str]:
    return {r["id"]: r["service"] for r in conn.execute("SELECT id, service FROM nodes")}
