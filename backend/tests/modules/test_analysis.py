"""AI 分析（docs/spec/backend.md 第 6 章、7.11）：不實際呼叫 Claude，用假的 generate 代替。"""

import httpx2
import pytest

from app.config import settings
from app.modules.analysis import generator, retriever
from app.modules.analysis import repository as repo
from app.modules.analysis.knowledge import split_sections
from app.modules.analysis.schemas import LlmAnswer
from app.modules.errors.schemas import ErrorGroup, NodeLocation, PropagationStep

# seeded 的資料：台灣時間 14:00–14:30
WINDOW = {"from": "2026-11-28T06:00:00Z", "to": "2026-11-28T06:30:00Z"}


def _group(code, status, kind, category, message, node="n1"):
    return ErrorGroup(
        id="g", location=NodeLocation(type="node", node_id=node), message=message,
        error_code=code, status_code=status, kind=kind, category=category,
        propagation_path=[PropagationStep(node_id=node, status_code=status, message=message)],
    )  # fmt: skip


def _db_timeout_id(client) -> str:
    groups = client.get("/api/error-groups").json()
    return next(g["id"] for g in groups if g["errorCode"] == "DB_TIMEOUT")


# ── 切段與查詢（純函式）──


def test_split_sections_by_heading_and_keep_keywords():
    md = "# 標題\n\n適用：DB_TIMEOUT、504\n\n開頭說明不算段落\n\n## 第一段\n內容 A\n\n## 第二段\n內容 B\n"
    chunks = split_sections("x.md", md)
    assert [(c.title, c.content) for c in chunks] == [("第一段", "內容 A"), ("第二段", "內容 B")]
    assert all(c.keywords == "DB_TIMEOUT、504" and c.doc == "x.md" for c in chunks)


def test_query_terms_skip_placeholders_short_words_and_duplicates():
    group = _group("DB_TIMEOUT", 504, "system", "database", "DB timeout <N>ms")
    terms = retriever.query_terms(group, ["payments_db", "DATABASE"])
    assert terms == ["DB_TIMEOUT", "504", "database", "system", "payments_db", "timeout"]


def test_to_match_quotes_each_term():
    assert retriever.to_match(["a-b", 'say "hi"']) == '"a-b" OR "say ""hi"""'


# ── 檢索：每一類錯誤都找到對應的 runbook ──


@pytest.mark.parametrize(
    ("group", "labels", "doc"),
    [
        (
            _group("DB_TIMEOUT", 504, "system", "database", "DB timeout <N>ms"),
            ["payments_db"],
            "database-timeout.md",
        ),
        (
            _group("PROVIDER_UNAVAILABLE", 503, "system", "thirdParty", "<N> Service Unavailable"),
            ["金流 API"],
            "third-party-provider.md",
        ),
        (
            _group(
                "CALL_TIMEOUT", None, "network", "timeout", "call payment timed out after <N>ms"
            ),
            ["create_order", "charge"],
            "call-timeout.md",
        ),
        (
            _group("CACHE_UNAVAILABLE", 503, "system", "cache", "connection reset by peer"),
            ["redis"],
            "cache-unavailable.md",
        ),
        (
            _group("INTERNAL_ERROR", 500, "system", "codeError", "KeyError: 'shipping_address'"),
            ["create_order"],
            "code-error.md",
        ),
        (
            _group("RATE_LIMITED", 429, "client", "uncategorized", "rate limit exceeded (<N>/min)"),
            ["POST /checkout"],
            "client-errors.md",
        ),
        (
            _group("OUT_OF_STOCK", 409, "business", "uncategorized", "stock not enough (sku=<ID>)"),
            ["reserve"],
            "business-errors.md",
        ),
    ],
)
def test_retrieve_finds_matching_runbook(client, group, labels, doc):
    found = retriever.retrieve(client.app.state.db, group, labels)
    assert len(found) == retriever.TOP_K
    assert found[0][0].doc == doc


def test_retrieve_keeps_section_order_within_runbook(client):
    group = _group("DB_TIMEOUT", 504, "system", "database", "DB timeout <N>ms")
    found = retriever.retrieve(client.app.state.db, group, ["payments_db"])
    assert [s.title for s, _ in found] == ["判斷是哪一種逾時", "慢查詢與鎖等待", "連線池耗盡"]


# ── 提示 ──


def test_prompt_numbers_runbook_and_wraps_logs(seeded):
    from app.modules.analysis.service import build_context

    db = seeded.app.state.db
    from app.modules.errors import service as errors
    from app.shared.time import Window

    group = errors.get_group(db, _db_timeout_id(seeded))
    context = build_context(
        db, group, Window("2026-11-28T06:00:00.000Z", "2026-11-28T06:30:00.000Z")
    )
    assert "<logs>" in context and "次數：" in context
    prompt = generator.build_prompt(context, [("a.md", "第一段", "A"), ("b.md", "第二段", "B")])
    assert '<runbook index="1" doc="a.md" title="第一段">' in prompt
    assert '<runbook index="2" doc="b.md" title="第二段">' in prompt


# ── API ──


def test_no_key_returns_retrieval_only(seeded):
    res = seeded.post(f"/api/errors/{_db_timeout_id(seeded)}/analysis", params=WINDOW)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "retrieval_only"
    assert body["summary"] == "" and body["steps"] == []
    assert [s["doc"] for s in body["sources"]] == ["database-timeout.md"] * 3
    assert set(body["sources"][0]) == {"doc", "title", "excerpt"}


def test_generated_result_is_cached_and_refresh_regenerates(seeded, monkeypatch):
    calls = []

    def fake_generate(prompt: str) -> LlmAnswer:
        calls.append(prompt)
        return LlmAnswer(
            summary="連線池耗盡", steps=["查慢查詢", "查批次作業"], cited_sources=[3, 1]
        )

    monkeypatch.setattr(generator, "generate", fake_generate)
    url = f"/api/errors/{_db_timeout_id(seeded)}/analysis"

    first = seeded.post(url, params=WINDOW).json()
    assert first["status"] == "generated"
    assert first["summary"] == "連線池耗盡" and first["steps"] == ["查慢查詢", "查批次作業"]
    # 只列出引用的段落，依相關度排序（不是依引用的順序）
    assert [s["title"] for s in first["sources"]] == ["判斷是哪一種逾時", "連線池耗盡"]

    assert seeded.post(url, params=WINDOW).json() == first  # 同一個時段：用存起來的結果
    assert len(calls) == 1

    seeded.post(url, params={**WINDOW, "refresh": "true"})  # refresh：重新分析
    assert len(calls) == 2

    seeded.post(url, params={**WINDOW, "to": "2026-11-28T06:25:00Z"})  # 不同時段：重新分析
    assert len(calls) == 3


def test_llm_failure_falls_back_and_is_not_cached(seeded, monkeypatch):
    results = iter([None, LlmAnswer(summary="ok", steps=[], cited_sources=[])])
    monkeypatch.setattr(generator, "generate", lambda prompt: next(results))
    url = f"/api/errors/{_db_timeout_id(seeded)}/analysis"

    assert seeded.post(url, params=WINDOW).json()["status"] == "retrieval_only"
    second = seeded.post(url, params=WINDOW).json()  # 失敗的結果沒有存，這次會重新呼叫
    assert second["status"] == "generated"
    assert len(second["sources"]) == 3  # 沒有標示引用時，全部列出


def test_generate_returns_none_on_connection_error(monkeypatch):
    class FailingClient:
        def __init__(self, **kwargs):
            self.messages = self

        def parse(self, **kwargs):
            import anthropic

            raise anthropic.APIConnectionError(request=httpx2.Request("POST", "https://example"))

    monkeypatch.setattr(settings, "anthropic_api_key", "test-key")
    monkeypatch.setattr(generator.anthropic, "Anthropic", FailingClient)
    assert generator.generate("prompt") is None


def test_generate_without_key_does_not_create_client(monkeypatch):
    monkeypatch.setattr(settings, "anthropic_api_key", "")
    monkeypatch.setattr(
        generator.anthropic, "Anthropic", lambda **kw: pytest.fail("不應該建立 client")
    )
    assert generator.generate("prompt") is None


def test_unknown_group_is_404(client):
    res = client.post("/api/errors/not-exist/analysis", params=WINDOW)
    assert res.status_code == 404


def test_empty_knowledge_is_503(seeded):
    repo.replace_knowledge(seeded.app.state.db, [])
    res = seeded.post(f"/api/errors/{_db_timeout_id(seeded)}/analysis", params=WINDOW)
    assert res.status_code == 503


def test_window_is_validated(client):
    res = client.post("/api/errors/x/analysis", params={"from": WINDOW["to"], "to": WINDOW["from"]})
    assert res.status_code == 422


# ── 保留最近一次的分析（BDD「保留上次的分析」）──


def _fake(monkeypatch, summary="連線池耗盡"):
    monkeypatch.setattr(
        generator, "generate", lambda prompt: LlmAnswer(summary=summary, steps=[], cited_sources=[])
    )


def test_latest_returns_most_recent_analysis_of_any_window(seeded, monkeypatch):
    gid = _db_timeout_id(seeded)
    url = f"/api/errors/{gid}/analysis"
    assert seeded.get(f"{url}/latest").json() is None  # 還沒分析過

    _fake(monkeypatch, "第一次")
    first = seeded.post(url, params=WINDOW).json()
    _fake(monkeypatch, "第二次")
    seeded.post(url, params={**WINDOW, "to": "2026-11-28T06:25:00Z"})

    latest = seeded.get(f"{url}/latest").json()
    assert latest["summary"] == "第二次"
    assert (latest["from"], latest["to"]) == (
        "2026-11-28T06:00:00.000Z",
        "2026-11-28T06:25:00.000Z",
    )
    assert first["createdAt"] <= latest["createdAt"]


def test_retrieval_only_is_not_kept_as_latest(seeded):
    gid = _db_timeout_id(seeded)
    seeded.post(f"/api/errors/{gid}/analysis", params=WINDOW)  # 沒有金鑰 → retrieval_only
    assert seeded.get(f"/api/errors/{gid}/analysis/latest").json() is None


def test_analyses_older_than_7_days_are_deleted(seeded, monkeypatch):
    gid = _db_timeout_id(seeded)
    db = seeded.app.state.db
    db.execute(
        'INSERT INTO analyses (error_group_id, "from", "to", created_at, result) VALUES (?, ?, ?, ?, ?)',
        ("old", "a", "b", "2000-01-01T00:00:00.000Z", "{}"),
    )
    db.commit()
    _fake(monkeypatch)
    seeded.post(f"/api/errors/{gid}/analysis", params=WINDOW)
    assert (
        db.execute("SELECT COUNT(*) FROM analyses WHERE error_group_id = 'old'").fetchone()[0] == 0
    )


def test_latest_unknown_group_is_404(client):
    assert client.get("/api/errors/not-exist/analysis/latest").status_code == 404


def test_old_analyses_table_without_created_at_is_rebuilt(tmp_path):
    from app.db import connect, init_schema

    conn = connect(tmp_path / "old.db")
    conn.execute('CREATE TABLE analyses (error_group_id TEXT, "from" TEXT, "to" TEXT, result TEXT)')
    init_schema(conn)
    columns = {row[1] for row in conn.execute("PRAGMA table_info(analyses)")}
    assert "created_at" in columns


def test_generate_logs_token_usage(monkeypatch, caplog):
    from types import SimpleNamespace

    answer = LlmAnswer(summary="ok", steps=[], cited_sources=[1])

    class OkClient:
        def __init__(self, **kwargs):
            self.messages = self

        def parse(self, **kwargs):
            return SimpleNamespace(
                stop_reason="end_turn", parsed_output=answer,
                usage=SimpleNamespace(input_tokens=2431, output_tokens=612),
            )  # fmt: skip

    monkeypatch.setattr(settings, "anthropic_api_key", "test-key")
    monkeypatch.setattr(generator.anthropic, "Anthropic", OkClient)
    with caplog.at_level("INFO", logger="uvicorn.error"):
        assert generator.generate("prompt") == answer
    assert "輸入 2431 tokens、輸出 612 tokens" in caplog.text
