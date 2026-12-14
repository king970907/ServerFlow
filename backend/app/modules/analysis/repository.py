import sqlite3

from app.db import transaction
from app.modules.analysis.knowledge import Chunk


def replace_knowledge(conn: sqlite3.Connection, chunks: list[Chunk]) -> None:
    """整個重建：清空段落 → 寫入 → 重建全文索引。"""
    with transaction(conn):
        conn.execute("DELETE FROM knowledge_chunks")
        conn.executemany(
            "INSERT INTO knowledge_chunks (doc, title, keywords, content) VALUES (?, ?, ?, ?)",
            [(c.doc, c.title, c.keywords, c.content) for c in chunks],
        )
        # external content 的 FTS 表不會自動同步，寫完後要求它依 knowledge_chunks 重建
        conn.execute("INSERT INTO knowledge_fts(knowledge_fts) VALUES ('rebuild')")


def search(conn: sqlite3.Connection, match: str, limit: int) -> list[sqlite3.Row]:
    """先選文件、再依文件順序取段落。

    bm25 分數越小越相關（權重依序是 title、keywords、content）。bm25 會依整段長度打折，
    直接排序時短的段落（例如「建議」）會排在前面；所以先用每份文件最好的分數決定文件順序，
    同一份文件裡照寫的順序（runbook 都是先「判斷」再「處理」）。"""
    return conn.execute(
        """
        WITH hits AS MATERIALIZED (  -- bm25 只能在直接查 FTS 的那一層算，先把結果固定下來
          SELECT c.id, c.doc, c.title, c.content, bm25(knowledge_fts, 3.0, 5.0, 1.0) AS score
          FROM knowledge_fts
          JOIN knowledge_chunks c ON c.id = knowledge_fts.rowid
          WHERE knowledge_fts MATCH ?
        ),
        docs AS (SELECT doc, MIN(score) AS best FROM hits GROUP BY doc)
        SELECT hits.doc, hits.title, hits.content, hits.score
        FROM hits JOIN docs ON docs.doc = hits.doc
        ORDER BY docs.best, hits.id
        LIMIT ?
        """,
        (match, limit),
    ).fetchall()


def chunk_count(conn: sqlite3.Connection) -> int:
    return conn.execute("SELECT COUNT(*) FROM knowledge_chunks").fetchone()[0]


def cached(conn: sqlite3.Connection, group_id: str, start: str, end: str) -> str | None:
    row = conn.execute(
        'SELECT result FROM analyses WHERE error_group_id = ? AND "from" = ? AND "to" = ?',
        (group_id, start, end),
    ).fetchone()
    return row["result"] if row else None


def latest(conn: sqlite3.Connection, group_id: str) -> str | None:
    row = conn.execute(
        "SELECT result FROM analyses WHERE error_group_id = ? ORDER BY created_at DESC LIMIT 1",
        (group_id,),
    ).fetchone()
    return row["result"] if row else None


def save(
    conn: sqlite3.Connection, group_id: str, start: str, end: str, created_at: str,
    result: str, keep_after: str,
) -> None:  # fmt: skip
    """寫入這次的結果，並刪掉 keep_after 之前的（保留 7 天）。"""
    with transaction(conn):
        conn.execute(
            'INSERT OR REPLACE INTO analyses (error_group_id, "from", "to", created_at, result) '
            "VALUES (?, ?, ?, ?, ?)",
            (group_id, start, end, created_at, result),
        )
        conn.execute("DELETE FROM analyses WHERE created_at < ?", (keep_after,))
