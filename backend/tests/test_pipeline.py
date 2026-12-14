"""
整個流程的測試：假服務寫入 span → 收集程式處理 → 檢查時間桶、gap、補收。
（輔助測試；判定規則的核心測試在 tests/collector/test_rules.py）
"""

from datetime import UTC, datetime, timedelta

import pytest

from app.collector.service import collect_bucket, collect_due
from app.db import connect, init_schema
from simulator.clock import TAIPEI
from simulator.scenario import collector_down
from simulator.topology import CHARGE, INVENTORY_DB
from simulator.writer import register_services, write_bucket

FIVE = timedelta(minutes=5)


def taipei(hour, minute):
    return datetime(2026, 11, 28, hour, minute, tzinfo=TAIPEI).astimezone(UTC)


@pytest.fixture
def db(tmp_path):
    conn = connect(tmp_path / "t.db")
    init_schema(conn)
    register_services(conn)
    return conn


def run(db, start, end):
    """照劇本從 start 跑到 end：每 5 分鐘寫入、收集（收集程式當機時跳過）；回傳每次的結果。"""
    results = {}
    bucket = start
    while bucket < end:
        write_bucket(db, bucket)
        boundary = bucket + FIVE
        if not collector_down(boundary):
            results[boundary] = collect_due(db, boundary)
        bucket = boundary
    return results


def test_collecting_the_same_bucket_twice_replaces_instead_of_adding(db):
    write_bucket(db, taipei(14, 10))
    first = collect_bucket(db, taipei(14, 10), taipei(14, 15), is_backfill=False)
    second = collect_bucket(db, taipei(14, 10), taipei(14, 16), is_backfill=False)
    assert first["errorCounts"] == second["errorCounts"]
    total = db.execute("SELECT SUM(count) FROM error_count_buckets").fetchone()[0]
    assert total == sum(c["count"] for c in first["errorCounts"])


def test_r3_7_errors_never_exceed_requests(db):
    run(db, taipei(14, 0), taipei(14, 30))
    assert (
        db.execute("SELECT COUNT(*) FROM node_metric_buckets WHERE errors > requests").fetchone()[0]
        == 0
    )


def test_r3_1_business_errors_are_not_counted_in_node_errors(db):
    # 15:00–15:10 charge 只有信用卡被拒（業務錯誤）；14:20–15:00 還有 payments_db 的偶發逾時，不能用
    run(db, taipei(15, 0), taipei(15, 10))
    charge_errors = db.execute(
        "SELECT SUM(errors) FROM node_metric_buckets WHERE node_id = ?", (CHARGE.id,)
    ).fetchone()[0]
    declined = db.execute(
        "SELECT SUM(b.count) FROM error_count_buckets b JOIN error_groups g ON g.id = b.error_group_id WHERE g.error_code = 'CARD_DECLINED'"
    ).fetchone()[0]
    assert declined > 0 and charge_errors == 0


def test_m14_source_offline_writes_a_gap_and_no_metrics(db):
    [result] = run(db, taipei(21, 0), taipei(21, 5))[taipei(21, 5)]
    assert result["gaps"] == [
        {
            "from": result["from"],
            "to": result["to"],
            "service": "inventory",
            "reason": "source_offline",
        }
    ]
    assert INVENTORY_DB.id not in {m["nodeId"] for m in result["nodeMetrics"]}


def test_m13_collector_offline_then_backfill(db):
    results = run(db, taipei(17, 55), taipei(18, 10))
    assert taipei(18, 5) not in results  # 18:05 那次當機
    latest, backfill = results[taipei(18, 10)]
    assert (latest["isBackfill"], backfill["isBackfill"]) == (False, True)
    assert latest["from"] == "2026-11-28T10:05:00.000Z"  # 先處理剛結束的 18:05–18:10
    assert backfill["from"] == "2026-11-28T10:00:00.000Z"  # 再補收 18:00–18:05
    assert backfill["gaps"] == [
        {
            "from": "2026-11-28T10:00:00.000Z",
            "to": "2026-11-28T10:03:00.000Z",
            "service": None,
            "reason": "collector_offline",
        }
    ]


def test_already_collected_boundary_returns_nothing(db):
    run(db, taipei(14, 0), taipei(14, 5))
    assert collect_due(db, taipei(14, 5)) == []


def test_only_keeps_the_last_24_hours(db):
    run(db, taipei(14, 0), taipei(14, 5))
    write_bucket(db, taipei(14, 0) + timedelta(hours=24))
    collect_due(db, taipei(14, 5) + timedelta(hours=24))
    oldest = db.execute("SELECT MIN(started_at) FROM spans").fetchone()[0]
    assert oldest >= "2026-11-29"
