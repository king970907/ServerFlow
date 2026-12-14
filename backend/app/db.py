"""SQLite 連線、交易、建立資料表（docs/spec/backend.md 第 4 章）。"""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from app.config import settings

SCHEMA_PATH = Path(__file__).with_name("schema.sql")


def connect(path: Path | None = None) -> sqlite3.Connection:
    """開一個連線；row_factory 讓查詢結果可以用欄位名稱取值（row["node_id"]）。
    一個連線同一時間只給一個執行緒用：API 每個請求開一個（deps.py），背景工作用自己的那一個。"""
    db_path = path or settings.active_database_path
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    # WAL：讀寫可以同時進行（收集程式寫入時，API 仍可讀取）
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """一段寫入要嘛全部成功、要嘛全部取消（例如整個時間桶一起取代）。"""
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def init_schema(conn: sqlite3.Connection) -> None:
    """建立所有資料表；schema.sql 都用 IF NOT EXISTS，重複執行沒關係。"""
    # 舊的資料庫：analyses 是在加上 created_at 之前建立的。IF NOT EXISTS 不會改已存在的表，
    # 要在建表之前先刪掉（這張表只是 AI 分析的結果，重建沒關係）
    columns = {row[1] for row in conn.execute("PRAGMA table_info(analyses)")}
    if columns and "created_at" not in columns:
        conn.execute("DROP TABLE analyses")
    conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))


def reset_demo_database(normal_path: Path, demo_path: Path) -> None:
    """只重建 Demo 專用 SQLite；路徑和正常資料庫相同時拒絕啟動。"""
    if normal_path.resolve() == demo_path.resolve():
        raise ValueError("DEMO_DATABASE_PATH 不可以和 DATABASE_PATH 相同")
    for path in (demo_path, Path(f"{demo_path}-wal"), Path(f"{demo_path}-shm")):
        if path.exists() and not path.is_file():
            raise ValueError(f"Demo 資料庫路徑不是檔案：{path}")
        path.unlink(missing_ok=True)
