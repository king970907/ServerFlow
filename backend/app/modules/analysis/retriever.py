"""檢索：由錯誤類型組成查詢 → FTS5 找出最相關的 runbook 段落（docs/spec/backend.md 第 6 章）。"""

import re
import sqlite3
from pathlib import Path

from app.modules.analysis import repository as repo
from app.modules.analysis.knowledge import split_sections
from app.modules.analysis.schemas import AnalysisSource
from app.modules.errors.schemas import ErrorGroup

TOP_K = 3
EXCERPT_CHARS = 120
# 英文單字（含底線，例如 DB_TIMEOUT）或 3 位數以上的數字；<N>、<ID> 這類佔位符會被略過
_WORD = re.compile(r"[A-Za-z_]{3,}|\d{3,}")


def index_knowledge(conn: sqlite3.Connection, folder: Path) -> int:
    """啟動時呼叫：讀 knowledge/*.md，切段後寫入索引。回傳段落數。"""
    chunks = [
        chunk
        for path in sorted(folder.glob("*.md"))
        for chunk in split_sections(path.name, path.read_text(encoding="utf-8"))
    ]
    repo.replace_knowledge(conn, chunks)
    return len(chunks)


def query_terms(group: ErrorGroup, node_labels: list[str]) -> list[str]:
    """組成查詢的詞：錯誤代碼、狀態碼、分類、種類、節點名稱、訊息裡的英文字。去重、保留順序。"""
    raw = [group.error_code, str(group.status_code or ""), group.category, group.kind]
    raw += node_labels
    raw += _WORD.findall(group.message)
    terms: list[str] = []
    seen: set[str] = set()
    for term in (t.strip() for t in raw):
        # trigram 至少要 3 個字才能比對；比對不分大小寫，所以去重也不分
        if len(term) >= 3 and term.lower() not in seen:
            seen.add(term.lower())
            terms.append(term)
    return terms


def to_match(terms: list[str]) -> str:
    """FTS5 的查詢語法：每個詞加雙引號（當成片語，避免 - 或 : 被當成運算子），用 OR 連接。"""
    return " OR ".join('"' + term.replace('"', '""') + '"' for term in terms)


def _excerpt(content: str) -> str:
    text = " ".join(content.split())
    return text if len(text) <= EXCERPT_CHARS else text[:EXCERPT_CHARS] + "…"


def retrieve(
    conn: sqlite3.Connection, group: ErrorGroup, node_labels: list[str], k: int = TOP_K
) -> list[tuple[AnalysisSource, str]]:
    """回傳 (引用資訊, 段落全文)；全文放進提示，引用資訊回給前端。"""
    terms = query_terms(group, node_labels)
    if not terms:
        return []
    rows = repo.search(conn, to_match(terms), k)
    return [
        (AnalysisSource(doc=r["doc"], title=r["title"], excerpt=_excerpt(r["content"])),
         r["content"])
        for r in rows
    ]  # fmt: skip
