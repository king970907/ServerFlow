"""可重現展示模式：固定 24 小時、手動前進、SSE 與正常模式隔離（R9）。"""

import asyncio
from datetime import UTC, datetime, timedelta

import pytest

from app.collector.service import collect_due
from app.db import connect, init_schema, reset_demo_database
from app.modules.stream.broadcaster import Broadcaster
from simulator.runner import DemoSession

FIXED_NOW = datetime(2026, 12, 1, 5, 0, tzinfo=UTC)


def _seed_snapshot(path):
    conn = connect(path)
    init_schema(conn)
    session = DemoSession(conn, collect_due, FIXED_NOW)
    session.seed()
    snapshot = (
        conn.execute("SELECT COUNT(*), MIN(started_at), MAX(started_at) FROM spans").fetchone(),
        conn.execute(
            "SELECT COUNT(*), SUM(requests), SUM(errors), MAX(start) FROM node_metric_buckets"
        ).fetchone(),
        conn.execute("SELECT COUNT(*), SUM(count) FROM error_count_buckets").fetchone(),
        conn.execute("SELECT COUNT(*) FROM error_groups").fetchone(),
    )
    conn.close()
    return tuple(tuple(row) for row in snapshot)


def test_r9_fixed_time_builds_same_24_hour_result(tmp_path):
    first = _seed_snapshot(tmp_path / "first.db")
    second = _seed_snapshot(tmp_path / "second.db")

    assert first == second
    assert first[1][3] == "2026-12-01T04:55:00.000Z"  # 最後一桶結束於固定的 05:00


def test_r9_demo_database_cannot_be_the_normal_database(tmp_path):
    normal = tmp_path / "normal.db"
    normal.write_text("keep", encoding="utf-8")

    with pytest.raises(ValueError, match="不可以和 DATABASE_PATH 相同"):
        reset_demo_database(normal, normal)

    assert normal.read_text(encoding="utf-8") == "keep"


def test_r9_demo_api_is_hidden_in_normal_mode(client):
    assert client.get("/api/demo/status").status_code == 404
    assert client.post("/api/demo/advance").status_code == 404


class FakeDemoRuntime:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 1, 5, 0, tzinfo=UTC)

    def advance(self):
        self.now += timedelta(minutes=5)
        return [
            {
                "collectedAt": "2026-12-01T05:05:08.000Z",
                "isBackfill": False,
                "bucketMinutes": 5,
                "from": "2026-12-01T05:00:00.000Z",
                "to": "2026-12-01T05:05:00.000Z",
                "nodeMetrics": [],
                "errorCounts": [],
                "gaps": [],
            }
        ]


def test_r9_advance_moves_five_minutes_and_publishes_sse(client):
    runtime = FakeDemoRuntime()
    broadcaster = Broadcaster()
    queue = broadcaster.subscribe()
    client.app.state.demo_runtime = runtime
    client.app.state.demo_lock = asyncio.Lock()
    client.app.state.broadcaster = broadcaster

    assert client.get("/api/demo/status").json() == {
        "enabled": True,
        "now": "2026-12-01T05:00:00.000Z",
    }
    response = client.post("/api/demo/advance")

    assert response.status_code == 200
    assert response.json() == {
        "enabled": True,
        "now": "2026-12-01T05:05:00.000Z",
    }
    result = queue.get_nowait()
    assert result["from"] == "2026-12-01T05:00:00.000Z"
    assert result["to"] == "2026-12-01T05:05:00.000Z"


def test_r9_real_demo_runtime_only_moves_when_advanced(tmp_path):
    conn = connect(tmp_path / "advance.db")
    init_schema(conn)
    runtime = DemoSession(conn, collect_due, FIXED_NOW)

    assert runtime.now == FIXED_NOW
    assert conn.execute("SELECT COUNT(*) FROM collector_runs").fetchone()[0] == 0

    [result] = runtime.advance()

    assert runtime.now == FIXED_NOW + timedelta(minutes=5)
    assert result["from"] == "2026-12-01T05:00:00.000Z"
    assert result["to"] == "2026-12-01T05:05:00.000Z"
    assert conn.execute("SELECT COUNT(*) FROM collector_runs").fetchone()[0] == 1
    conn.close()
