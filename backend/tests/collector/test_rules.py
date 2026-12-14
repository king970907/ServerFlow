"""
判定規則的核心測試（docs/rules/rules.md R1–R4）：用手寫的 span，不依賴假服務的劇本。
測試名稱標 R 編號。
"""

from app.collector.rules import (
    Span,
    category,
    error_kind,
    find_origins,
    group_id,
    is_error,
    normalize,
)  # fmt: skip

CHECKOUT, CREATE, CHARGE, PAYDB, ORDERDB, RESERVE, INVDB, LIST, PRODUCTS = (
    "checkout", "create", "charge", "paydb", "orderdb", "reserve", "invdb", "list", "products"
)  # fmt: skip
KINDS = {PAYDB: "database", ORDERDB: "database", INVDB: "database", CHARGE: "api",
         CREATE: "api", CHECKOUT: "api", "redis": "cache", "provider": "external"}  # fmt: skip


def span(sid, parent, node, status=200, code=None, kind=None, msg=None, peer=None, req="r1"):
    return Span(req, sid, parent, node, "2026-11-28T06:13:00.000Z", 10, status, code, kind, msg,
                peer)  # fmt: skip


def payments_timeout(req="r1"):
    """payments_db 504 → charge 500 → create_order 500 → checkout 502"""
    return [
        span("s1", None, CHECKOUT, 502, "DOWNSTREAM_FAILED", msg="create_order returned 500", req=req),
        span("s2", "s1", CREATE, 500, "DOWNSTREAM_FAILED", msg="charge returned 500", req=req),
        span("s3", "s2", ORDERDB, req=req),
        span("s4", "s2", CHARGE, 500, "DOWNSTREAM_FAILED", msg="payments_db returned 504", req=req),
        span("s5", "s4", PAYDB, 504, "DB_TIMEOUT", msg="DB timeout 3043ms", req=req),
    ]  # fmt: skip


# ── R1 錯誤種類 ──


def test_r1_429_is_always_client_even_if_labeled_system():
    assert error_kind(span("s1", None, CHECKOUT, 429, "RATE_LIMITED", kind="system")) == "client"


def test_r1_uses_the_label_when_present():
    assert error_kind(span("s1", None, CHARGE, 402, "CARD_DECLINED", kind="business")) == "business"


def test_r1_no_label_means_system():
    assert error_kind(span("s1", None, PAYDB, 500, "INTERNAL_ERROR")) == "system"


def test_r1_business_and_client_errors_are_not_errors():
    assert not is_error(span("s1", None, CHARGE, 402, "CARD_DECLINED", kind="business"))
    assert not is_error(span("s1", None, CHECKOUT, 422, "VALIDATION_ERROR", kind="client"))


# ── R2 正規化 ──


def test_r2_normalize_numbers_ids_and_skus():
    assert normalize("DB timeout after 3021ms") == "DB timeout after <N>ms"
    assert normalize("order 8f2a41c7 not found") == "order <ID> not found"
    assert normalize("stock not enough (sku=A-1029)") == "stock not enough (sku=<ID>)"
    assert normalize("user 550e8400-e29b-41d4-a716-446655440000 x") == "user <ID> x"


# ── R3 錯誤來源與傳播路徑 ──


def test_r3_2_r3_3_origin_is_the_deepest_error_and_path_goes_up_to_entry():
    [origin] = find_origins(payments_timeout())
    assert origin.location.type == "node" and origin.location.node_id == PAYDB
    assert [s.node_id for s in origin.path] == [PAYDB, CHARGE, CREATE, CHECKOUT]


def test_r3_2_call_failure_is_located_on_the_call_and_path_starts_at_caller():
    spans = [
        span("s1", None, CHECKOUT, 502, "DOWNSTREAM_FAILED", msg="create_order returned 504"),
        span("s2", "s1", CREATE, 504, "CALL_TIMEOUT", kind="network",
             msg="call payment timed out after 3000ms", peer=CHARGE),
    ]  # fmt: skip
    [origin] = find_origins(spans)
    assert origin.location.type == "call"
    assert (origin.location.caller_id, origin.location.callee_id) == (CREATE, CHARGE)
    assert [s.node_id for s in origin.path] == [CREATE, CHECKOUT]  # 被呼叫端不在路徑上


def test_r3_3_path_stops_when_the_caller_recovers():
    spans = [
        span("s1", None, CHECKOUT),
        span("s2", "s1", CREATE),  # 重試後成功
        span("s3", "s2", ORDERDB, 504, "DB_TIMEOUT", msg="DB timeout 3000ms"),
    ]
    [origin] = find_origins(spans)
    assert [s.node_id for s in origin.path] == [ORDERDB]


def test_r3_3_path_stops_when_the_caller_fails_because_of_a_later_call():
    # order_db 逾時被 create_order 處理掉；之後 charge 失敗，create_order 才失敗
    spans = [
        Span(
            "r1",
            "s1",
            None,
            CHECKOUT,
            "2026-11-28T12:05:00.000Z",
            900,
            502,
            "DOWNSTREAM_FAILED",
            None,
            "x",
        ),
        Span(
            "r1",
            "s2",
            "s1",
            CREATE,
            "2026-11-28T12:05:00.001Z",
            890,
            500,
            "DOWNSTREAM_FAILED",
            None,
            "charge returned 500",
        ),
        Span(
            "r1",
            "s3",
            "s2",
            ORDERDB,
            "2026-11-28T12:05:00.002Z",
            300,
            504,
            "DB_TIMEOUT",
            None,
            "DB timeout 300ms",
        ),
        Span(
            "r1",
            "s4",
            "s2",
            CHARGE,
            "2026-11-28T12:05:00.400Z",
            400,
            503,
            "PROVIDER_UNAVAILABLE",
            None,
            "503 Service Unavailable",
        ),
    ]
    paths = {o.span.node_id: [s.node_id for s in o.path] for o in find_origins(spans)}
    assert paths[ORDERDB] == [ORDERDB]  # 不是它讓 create_order 失敗的
    assert paths[CHARGE] == [CHARGE, CREATE, CHECKOUT]


def test_r3_1_business_error_does_not_propagate():
    spans = [
        span("s1", None, CHECKOUT),
        span("s2", "s1", CHARGE, 402, "CARD_DECLINED", kind="business", msg="card declined (code 51)"),
    ]  # fmt: skip
    [origin] = find_origins(spans)
    assert [s.node_id for s in origin.path] == [CHARGE]
    assert not is_error(origin.span)


def test_r3_5_same_origin_different_direction_is_a_different_group():
    via_reserve = find_origins([
        span("s1", None, CHECKOUT, 502, "DOWNSTREAM_FAILED", msg="x"),
        span("s2", "s1", RESERVE, 500, "DOWNSTREAM_FAILED", msg="x"),
        span("s3", "s2", INVDB, 504, "DB_TIMEOUT", msg="DB timeout 3001ms"),
    ])[0]  # fmt: skip
    via_list = find_origins([
        span("s1", None, PRODUCTS, 502, "DOWNSTREAM_FAILED", msg="x"),
        span("s2", "s1", LIST, 500, "DOWNSTREAM_FAILED", msg="x"),
        span("s3", "s2", INVDB, 504, "DB_TIMEOUT", msg="DB timeout 2987ms"),
    ])[0]  # fmt: skip
    assert via_reserve.location == via_list.location
    assert group_id(via_reserve) != group_id(via_list)


def test_r3_5_same_error_with_different_numbers_is_the_same_group():
    a = find_origins(payments_timeout("r1"))[0]
    b = find_origins([s if s.node_id != PAYDB else span("s5", "s4", PAYDB, 504, "DB_TIMEOUT",
                      msg="DB timeout 2999ms", req="r2") for s in payments_timeout("r2")])[0]  # fmt: skip
    assert group_id(a) == group_id(b)


def test_r3_6_one_origin_per_request_in_sequential_calls():
    assert len(find_origins(payments_timeout())) == 1


# ── R4 錯誤分類 ──


def test_r4_category_priority():
    [db] = find_origins(payments_timeout())
    assert category(db, KINDS) == "database"  # 也是 504，但資料庫優先

    call = find_origins([span("s1", None, CREATE, 504, "CALL_TIMEOUT", kind="network",
                              msg="call payment timed out after 3000ms", peer=CHARGE)])[0]  # fmt: skip
    assert category(call, KINDS) == "timeout"  # 被呼叫端 charge 是 api

    code = find_origins([span("s1", None, CREATE, 500, "INTERNAL_ERROR", msg="KeyError: 'x'")])[0]
    assert category(code, KINDS) == "codeError"

    eof = find_origins([span("s1", None, CHARGE, 502, "UNKNOWN", msg="unexpected EOF")])[0]
    assert category(eof, KINDS) == "uncategorized"
