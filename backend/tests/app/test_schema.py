from app.db import connect, init_schema

TABLES = {
    "services",
    "nodes",
    "node_parents",
    "spans",
    "heartbeats",
    "error_groups",
    "error_occurrences",
    "node_metric_buckets",
    "error_count_buckets",
    "data_gaps",
    "collector_runs",
    "analyses",
}


def test_init_schema_creates_all_tables(tmp_path):
    conn = connect(tmp_path / "t.db")
    init_schema(conn)
    rows = conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
    assert TABLES <= {row["name"] for row in rows}


def test_init_schema_can_run_twice(tmp_path):
    conn = connect(tmp_path / "t.db")
    init_schema(conn)
    init_schema(conn)  # IF NOT EXISTS：重複執行不會出錯
