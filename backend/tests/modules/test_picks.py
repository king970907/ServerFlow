"""R8 請求追蹤的挑選：核心測試（docs/rules/rules.md 第 8 章）。"""

from app.modules.errors.picks import Req, median, order, pick


def req(rid, total, at="2026-11-28T06:00:00.000Z"):
    return Req(rid, at, total)


def test_r8_slowest_representative_fastest():
    reqs = [req("a", 100), req("b", 3000), req("c", 3100), req("d", 2900), req("e", 3200)]
    assert pick(reqs, "slowest").request_id == "e"
    assert pick(reqs, "fastest").request_id == "a"
    assert pick(reqs, "representative").request_id == "b"  # 中位數 3000


def test_r8_median_of_even_count_is_the_average_of_the_middle_two():
    assert median([100, 200, 300, 400]) == 250


def test_r8_ties_pick_the_later_one():
    early = req("early", 500, "2026-11-28T06:00:00.000Z")
    late = req("late", 500, "2026-11-28T06:04:00.000Z")
    assert pick([early, late], "slowest").request_id == "late"
    assert [r.request_id for r in order([early, late], "fastest")] == ["late", "early"]


def test_r8_single_request_is_every_pick():
    only = [req("x", 800)]
    assert {pick(only, h).request_id for h in ("slowest", "fastest", "representative")} == {"x"}


def test_r8_list_orders():
    reqs = [
        req("a", 200, "2026-11-28T06:03:00.000Z"),
        req("b", 3000, "2026-11-28T06:01:00.000Z"),
        req("c", 100, "2026-11-28T06:02:00.000Z"),
    ]
    assert [r.request_id for r in order(reqs, "slowest")] == ["b", "a", "c"]
    assert [r.request_id for r in order(reqs, "fastest")] == ["c", "a", "b"]
    assert [r.request_id for r in order(reqs, "time")] == ["b", "c", "a"]
