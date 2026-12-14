"""FastAPI 的依賴注入：路由需要資料庫時，參數型別寫 DbConn 就會拿到連線。"""

import sqlite3
from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends

from app.db import connect


def get_db() -> Iterator[sqlite3.Connection]:
    """
    每個請求開自己的連線，回應後關閉。
    sqlite3 的連線不能同時被多個執行緒使用；FastAPI 會用不同的執行緒同時處理請求
    （打開邊欄時就同時有 4 個），共用一個連線會讀到被打亂的資料。
    """
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


# Annotated：把「型別」和「怎麼取得」綁在一起，每個路由只要寫 db: DbConn
DbConn = Annotated[sqlite3.Connection, Depends(get_db)]
