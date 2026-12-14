"""API 測試：回傳格式符合 data-model（camelCase）、參數驗證、404（docs/spec/backend.md 第 7 章）。"""

W = {"from": "2026-11-28T06:00:00Z", "to": "2026-11-28T06:30:00Z"}  # 台灣時間 14:00–14:30


def payments_timeout(client):
    groups = client.get("/api/error-groups").json()
    return next(
        g for g in groups if g["errorCode"] == "DB_TIMEOUT" and len(g["propagationPath"]) == 4
    )


def test_topology(seeded):
    body = seeded.get("/api/topology").json()
    assert len(body["services"]) == 5 and len(body["nodes"]) == 12
    inventory_db = next(n for n in body["nodes"] if n["label"] == "inventory_db")
    assert len(inventory_db["parents"]) == 2  # 被 reserve 與 list_products 呼叫


def test_error_groups_use_data_model_fields(seeded):
    group = payments_timeout(seeded)
    assert set(group) == {
        "id",
        "location",
        "message",
        "errorCode",
        "statusCode",
        "kind",
        "category",
        "propagationPath",
    }
    assert group["location"]["type"] == "node" and group["category"] == "database"
    call = next(
        g for g in seeded.get("/api/error-groups").json() if g["location"]["type"] == "call"
    )
    assert set(call["location"]) == {"type", "callerId", "calleeId"} and call["statusCode"] is None


def test_metrics(seeded):
    body = seeded.get("/api/metrics", params=W).json()
    assert body["bucketMinutes"] == 5 and body["from"] == "2026-11-28T06:00:00.000Z"
    assert {b["start"] for b in body["nodeMetrics"]} == {
        f"2026-11-28T06:{m:02d}:00.000Z" for m in range(0, 30, 5)
    }
    assert all(
        set(b) == {"nodeId", "start", "requests", "errors", "p95Ms"} for b in body["nodeMetrics"]
    )


def test_metrics_defaults_to_the_last_24_hours(seeded):
    body = seeded.get("/api/metrics").json()
    assert body["to"] == "2026-11-28T06:30:00.000Z"  # 「現在」= 最新收集的時間桶結束


def test_time_window_validation(seeded):
    assert seeded.get("/api/metrics", params={"from": W["to"], "to": W["from"]}).status_code == 422
    assert (
        seeded.get(
            "/api/metrics", params={"from": "2026-11-26T00:00:00Z", "to": W["to"]}
        ).status_code
        == 422
    )
    assert (
        seeded.get("/api/metrics", params={"from": "not-a-time", "to": W["to"]}).status_code == 422
    )
    assert seeded.get("/api/metrics", params={"from": W["from"]}).status_code == 422


def test_summary_trace_requests_and_logs(seeded):
    gid = payments_timeout(seeded)["id"]
    summary = seeded.get(f"/api/errors/{gid}/summary", params=W).json()
    assert summary["count"] > 0 and summary["minMs"] <= summary["medianMs"] <= summary["maxMs"]

    trace = seeded.get(f"/api/errors/{gid}/trace", params=W).json()
    assert trace["pick"] == "representative" and trace["spans"][0]["parentId"] is None
    assert [s["isOrigin"] for s in trace["spans"]].count(True) == 1

    slowest = seeded.get(f"/api/errors/{gid}/requests", params={**W, "order": "slowest"}).json()
    assert len(slowest) == 10 and slowest[0]["durationMs"] == summary["maxMs"]
    assert (
        slowest[0]["entryStatusCode"] == 502
        and slowest[0]["originDurationMs"] <= slowest[0]["durationMs"]
    )

    fastest = seeded.get(f"/api/errors/{gid}/requests", params={**W, "order": "fastest"}).json()
    assert fastest[0]["durationMs"] == summary["minMs"]

    one = seeded.get(
        f"/api/requests/{slowest[0]['requestId']}", params={"errorGroupId": gid}
    ).json()
    assert one["pick"] is None and one["totalMs"] == slowest[0]["durationMs"]

    logs = seeded.get(f"/api/errors/{gid}/logs", params=W).json()
    assert len(logs) == 5 and logs[0]["timestamp"] >= logs[-1]["timestamp"]  # 由新到舊
    assert logs[0]["level"] == "error" and "<N>" not in logs[0]["message"]  # 原始訊息


def test_r8_fastest_request_is_the_fast_rejection(seeded):
    gid = payments_timeout(seeded)["id"]
    [first] = seeded.get(
        f"/api/errors/{gid}/requests", params={**W, "order": "fastest", "limit": 1}
    ).json()
    assert (first["statusCode"], first["errorCode"]) == (503, "DB_POOL_EXHAUSTED")


def test_export_returns_every_request_in_time_order(seeded):
    gid = payments_timeout(seeded)["id"]
    summary = seeded.get(f"/api/errors/{gid}/summary", params=W).json()
    rows = seeded.get(
        f"/api/errors/{gid}/requests", params={**W, "order": "time", "limit": 5000}
    ).json()
    assert len(rows) == summary["count"]
    assert [r["occurredAt"] for r in rows] == sorted(r["occurredAt"] for r in rows)


def test_not_found_and_invalid_params(seeded):
    assert seeded.get("/api/errors/nope/summary", params=W).status_code == 404
    gid = payments_timeout(seeded)["id"]
    assert seeded.get("/api/requests/nope", params={"errorGroupId": gid}).status_code == 404
    assert (
        seeded.get(f"/api/errors/{gid}/requests", params={**W, "order": "random"}).status_code
        == 422
    )
    assert seeded.get(f"/api/errors/{gid}/requests", params={**W, "limit": 9999}).status_code == 422


def test_empty_window_returns_null_or_empty(seeded):
    gid = payments_timeout(seeded)["id"]
    night = {"from": "2026-11-27T18:00:00Z", "to": "2026-11-27T19:00:00Z"}
    assert seeded.get(f"/api/errors/{gid}/summary", params=night).json() is None
    assert seeded.get(f"/api/errors/{gid}/requests", params=night).json() == []
