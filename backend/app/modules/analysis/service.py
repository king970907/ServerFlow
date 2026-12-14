"""AI 分析的流程：快取 → 檢索 → 組提示 → 產生（docs/spec/backend.md 第 6 章、7.11）。"""

import sqlite3
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from app.modules.analysis import generator, retriever
from app.modules.analysis import repository as repo
from app.modules.analysis.schemas import Analysis, LlmAnswer
from app.modules.errors import service as errors
from app.modules.errors.schemas import ErrorGroup
from app.modules.topology import service as topology
from app.shared.time import Window, iso

NotFound = errors.NotFound
KEEP = timedelta(days=7)  # 分析結果保留 7 天：事後檢討還找得到；一筆只有幾百個字
# 畫面顯示台灣時間，給 Claude 的時間也用台灣時間，回答裡引用的時間才對得上
TAIPEI = ZoneInfo("Asia/Taipei")


def _local(value: str) -> str:
    return (
        datetime.fromisoformat(value.replace("Z", "+00:00"))
        .astimezone(TAIPEI)
        .strftime("%m/%d %H:%M:%S")
    )


class RetrievalFailed(Exception):
    """知識庫是空的或檢索不到任何段落；路由會轉成 503。"""


def _node_labels(conn: sqlite3.Connection) -> dict[str, str]:
    return {n.id: n.label for n in topology.get_topology(conn).nodes}


def _location_labels(group: ErrorGroup, labels: dict[str, str]) -> list[str]:
    loc = group.location
    ids = [loc.node_id] if loc.type == "node" else [loc.caller_id, loc.callee_id]
    return [labels.get(i, i) for i in ids]


def build_context(conn: sqlite3.Connection, group: ErrorGroup, window: Window) -> str:
    """錯誤摘要：給 Claude 的事實。只用平台算好的資料（次數、路徑、log、請求追蹤）。"""
    labels = _node_labels(conn)
    path = " → ".join(labels.get(s.node_id, s.node_id) for s in group.propagation_path)
    lines = [
        "<error>",
        f"錯誤訊息（正規化後）：{group.message}",
        f"錯誤代碼：{group.error_code}；狀態碼：{group.status_code}",
        f"種類：{group.kind}；分類：{group.category}",
        f"錯誤來源：{' → '.join(_location_labels(group, labels))}",
        f"傳播路徑（由來源往入口）：{path}",
        f"選取時段（台灣時間）：{_local(window.start)} 到 {_local(window.end)}",
    ]
    summary = errors.summary(conn, group.id, window)
    if summary is None:
        lines.append("選取時段內沒有發生。")
    else:
        lines.append(
            f"次數：{summary.count}；總耗時中位數 {summary.median_ms}ms、"
            f"最快 {summary.min_ms}ms、最慢 {summary.max_ms}ms"
        )
        for order in ("fastest", "slowest"):
            items = errors.requests(conn, group.id, order, 3, window)
            text = "、".join(
                f"{i.status_code or '-'} {i.error_code} {i.origin_duration_ms}ms" for i in items
            )
            name = "最快" if order == "fastest" else "最慢"
            lines.append(f"{name} 3 筆（錯誤來源的狀態、代碼、耗時）：{text}")
    lines.append("</error>")

    logs = errors.logs(conn, group.id, 5, window)
    if logs:
        lines.append("<logs>")
        lines += [f"{_local(e.timestamp)} {e.level} {e.request_id} {e.message}" for e in logs]
        lines.append("</logs>")
    return "\n".join(lines)


def analyze(
    conn: sqlite3.Connection,
    group_id: str,
    window: Window,
    refresh: bool = False,
    generate: Callable[[str], LlmAnswer | None] | None = None,
) -> Analysis:
    """generate：測試時可以換掉，預設呼叫 Claude。"""
    generate = generate or generator.generate
    group = errors.get_group(conn, group_id)  # 不存在時丟 NotFound
    now = datetime.now(UTC)
    window_fields = {"from_": window.start, "to": window.end, "created_at": iso(now)}

    if not refresh and (saved := repo.cached(conn, group_id, window.start, window.end)):
        return Analysis.model_validate_json(saved)  # 同一個錯誤類型與時段，不重複呼叫 LLM

    labels = _node_labels(conn)
    found = retriever.retrieve(conn, group, _location_labels(group, labels))
    if not found:
        raise RetrievalFailed("檢索不到 runbook 段落（知識庫可能還沒建立）")
    sources = [source for source, _ in found]

    prompt = generator.build_prompt(
        build_context(conn, group, window),
        [(s.doc, s.title, content) for s, content in found],
    )
    answer = generate(prompt)
    if answer is None:
        # 沒有金鑰或 LLM 失敗：只回檢索結果。不存起來，設定好金鑰後再按一次就會產生
        return Analysis(
            status="retrieval_only", summary="", steps=[], sources=sources, **window_fields
        )

    # 只列出 Claude 實際引用的段落（保持相關度順序）；沒有標示時全部列出
    cited = [s for i, s in enumerate(sources, start=1) if i in answer.cited_sources] or sources
    result = Analysis(
        status="generated", summary=answer.summary, steps=answer.steps, sources=cited,
        **window_fields,
    )  # fmt: skip
    repo.save(
        conn, group_id, window.start, window.end, result.created_at,
        result.model_dump_json(by_alias=True), keep_after=iso(now - KEEP),
    )  # fmt: skip
    return result


def latest(conn: sqlite3.Connection, group_id: str) -> Analysis | None:
    """這個錯誤類型最近一次的分析（任何時段）；只讀資料庫，不呼叫 LLM。"""
    errors.get_group(conn, group_id)  # 不存在時丟 NotFound
    saved = repo.latest(conn, group_id)
    return Analysis.model_validate_json(saved) if saved else None
