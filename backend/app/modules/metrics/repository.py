import sqlite3


def latest_bucket(conn: sqlite3.Connection) -> str | None:
    return conn.execute("SELECT MAX(bucket_start) FROM collector_runs").fetchone()[0]


def node_metrics(conn: sqlite3.Connection, start: str, end: str) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT node_id, start, requests, errors, p95_ms FROM node_metric_buckets"
        " WHERE start >= ? AND start < ? ORDER BY start, node_id",
        (start, end),
    ).fetchall()


def error_counts(conn: sqlite3.Connection, start: str, end: str) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT error_group_id, start, count FROM error_count_buckets"
        " WHERE start >= ? AND start < ? ORDER BY start, error_group_id",
        (start, end),
    ).fetchall()


def gaps(conn: sqlite3.Connection, start: str, end: str) -> list[sqlite3.Row]:
    return conn.execute(
        'SELECT "from", "to", service, reason FROM data_gaps WHERE "from" < ? AND "to" > ?'
        ' ORDER BY "from"',
        (end, start),
    ).fetchall()
