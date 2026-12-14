"""
假服務的測試：確認劇本裡的每種故障與斷線都有寫出對應的 span。
這些是輔助測試。判定規則的核心測試在 tests/collector/。
"""

from collections import defaultdict
from datetime import UTC, datetime

from simulator.clock import TAIPEI
from simulator.generate import generate_bucket
from simulator.topology import (
    CHARGE,
    CREATE_ORDER,
    INVENTORY_DB,
    LIST_PRODUCTS,
    PAYMENT_PROVIDER,
    PAYMENTS_DB,
    PRODUCTS,
    RESERVE,
)  # fmt: skip

# 欄位位置：見 simulator/generate.py 的 SpanRow
REQ, PARENT, NODE, START, STATUS, CODE, KIND, MSG, PEER = 0, 2, 3, 4, 6, 7, 8, 9, 10


def taipei(hour: int, minute: int) -> datetime:
    """台灣時間 2026-11-28 的時:分 → UTC"""
    return datetime(2026, 11, 28, hour, minute, tzinfo=TAIPEI).astimezone(UTC)


def by_request(spans):
    requests = defaultdict(list)
    for row in spans:
        requests[row[REQ]].append(row)
    return requests


def requests_with(spans, node, code):
    return [rows for rows in by_request(spans).values()
            if any(r[NODE] == node.id and r[CODE] == code for r in rows)]  # fmt: skip


def test_same_bucket_always_generates_the_same_spans():
    assert generate_bucket(taipei(14, 10)).spans == generate_bucket(taipei(14, 10)).spans


def test_every_request_has_one_entry_span():
    for rows in by_request(generate_bucket(taipei(14, 10)).spans).values():
        assert sum(1 for r in rows if r[PARENT] is None) == 1


def test_m1_payments_db_timeout_propagates_and_stops_later_calls():
    failed = requests_with(generate_bucket(taipei(14, 10)).spans, PAYMENTS_DB, "DB_TIMEOUT")
    assert failed
    for rows in failed:
        statuses = {r[NODE]: r[STATUS] for r in rows}
        assert statuses[CHARGE.id] == 500 and statuses[CREATE_ORDER.id] == 500
        assert PAYMENT_PROVIDER.id not in statuses  # 依序呼叫：charge 失敗後不再呼叫金流 API


def test_m2_call_timeout_leaves_no_callee_span():
    failed = requests_with(generate_bucket(taipei(14, 10)).spans, CREATE_ORDER, "CALL_TIMEOUT")
    assert failed
    for rows in failed:
        assert CHARGE.id not in {r[NODE] for r in rows}
        caller = next(r for r in rows if r[NODE] == CREATE_ORDER.id)
        assert caller[KIND] == "network" and "timed out after" in caller[MSG]
        assert caller[PEER] == CHARGE.id  # 呼叫端記錄了等不到回應的對象


def test_m7_business_error_does_not_fail_the_caller():
    declined = requests_with(generate_bucket(taipei(14, 30)).spans, CHARGE, "CARD_DECLINED")
    assert declined
    for rows in declined:
        assert next(r for r in rows if r[NODE] == CREATE_ORDER.id)[STATUS] == 200


def test_m3_inventory_db_fails_in_both_directions():
    spans = generate_bucket(taipei(10, 5)).spans
    failed = requests_with(spans, INVENTORY_DB, "DB_TIMEOUT")
    callers = {
        r[NODE] for rows in failed for r in rows if r[NODE] in (RESERVE.id, LIST_PRODUCTS.id)
    }
    assert callers == {RESERVE.id, LIST_PRODUCTS.id}


def test_system_errors_may_have_no_kind_label():
    # R1：沒有標示時，收集程式要當成 system
    timeouts = [r for r in generate_bucket(taipei(14, 10)).spans if r[CODE] == "DB_TIMEOUT"]
    assert timeouts and all(r[KIND] is None for r in timeouts)


def test_raw_message_contains_real_values():
    timeout = next(r for r in generate_bucket(taipei(14, 10)).spans if r[CODE] == "DB_TIMEOUT")
    assert timeout[MSG] == f"DB timeout {timeout[5]}ms"  # R2 之後會正規化成 DB timeout <N>ms


def test_m11_no_product_traffic_at_night():
    spans = generate_bucket(taipei(3, 0)).spans
    assert not any(r[NODE] == PRODUCTS.id for r in spans)


def test_m14_inventory_offline_sends_no_spans_or_heartbeats():
    batch = generate_bucket(taipei(21, 0))
    inventory = {INVENTORY_DB.id, RESERVE.id, LIST_PRODUCTS.id}
    assert not any(r[NODE] in inventory for r in batch.spans)
    assert "inventory" not in {service for service, _ in batch.heartbeats}
    assert "payment" in {service for service, _ in batch.heartbeats}


def test_m13_logs_lost_before_18_03():
    batch = generate_bucket(taipei(18, 0))
    assert batch.spans
    assert all(r[START] >= "2026-11-28T10:03" for r in batch.spans)
    assert len(batch.heartbeats) == 50  # 心跳照常（斷的是收集程式，不是服務）


def test_m16_one_off_error_happens_exactly_once():
    spans = generate_bucket(taipei(7, 15)).spans
    assert sum(1 for r in spans if r[MSG] and r[MSG].startswith("ValueError")) == 1
