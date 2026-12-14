"""
假服務的排程（demo 用的接線）：
- 啟動時：寫入過去 24 小時的資料；再依時間順序，每 5 分鐘呼叫一次收集程式（照劇本跳過當機的那次）
- 之後：每 5 分鐘寫入剛結束的時間桶，接著呼叫收集程式，把結果交給 on_results（第 5 段接 SSE）

收集程式由 main.py 傳進來（collect），假服務不直接 import 平台。
"""

import asyncio
import logging
import sqlite3
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any

from simulator.clock import BUCKET, floor_to_bucket
from simulator.scenario import collector_down
from simulator.writer import bucket_written, register_services, write_bucket

log = logging.getLogger("uvicorn.error")

HISTORY = timedelta(hours=24)

Collect = Callable[[sqlite3.Connection, datetime], list[dict[str, Any]]]
OnResults = Callable[[list[dict[str, Any]]], Awaitable[None]]


class DemoSession:
    """固定時間的展示工作階段；只有手動 advance() 才會產生下一個時間桶。"""

    def __init__(self, conn: sqlite3.Connection, collect: Collect, now: datetime) -> None:
        self.conn = conn
        self.collect = collect
        self.now = floor_to_bucket(now)

    def seed(self) -> int:
        """用固定現在時間建立前 24 小時，並走和平常相同的 Collector。"""
        return backfill(self.conn, self.collect, now=self.now)

    def advance(self) -> list[dict[str, Any]]:
        """往前 5 分鐘：先寫原始資料，再收集並回傳要廣播的結果。"""
        start = self.now
        boundary = start + BUCKET
        write_bucket(self.conn, start)
        results = [] if collector_down(boundary) else self.collect(self.conn, boundary)
        self.now = boundary
        return results


def backfill(conn: sqlite3.Connection, collect: Collect | None = None, now: datetime | None = None):
    """寫入過去 24 小時還沒寫過的時間桶；有傳 collect 時，接著依序收集。回傳寫入的時間桶數。"""
    register_services(conn)
    end = floor_to_bucket(now or datetime.now(UTC))
    written = 0
    bucket = end - HISTORY
    while bucket < end:
        if not bucket_written(conn, bucket):
            write_bucket(conn, bucket)
            written += 1
        bucket += BUCKET

    if collect:
        # 照時間順序在每個 5 分鐘收集一次，和平常一樣（包括當機與補收）
        boundary = end - HISTORY + BUCKET
        while boundary <= end:
            if not collector_down(boundary):
                collect(conn, boundary)
            boundary += BUCKET
    return written


async def run_forever(
    conn: sqlite3.Connection, collect: Collect | None = None, on_results: OnResults | None = None
) -> None:
    """每 5 分鐘：寫入剛結束的時間桶，收集，交出結果。"""
    while True:
        now = datetime.now(UTC)
        boundary = floor_to_bucket(now) + BUCKET
        await asyncio.sleep((boundary - now).total_seconds() + 8)  # 過 8 秒，等 log 都送到
        # 寫入、收集都要花一點時間，放到別的執行緒，不卡住 API
        await asyncio.to_thread(write_bucket, conn, boundary - BUCKET)
        if collect is None or collector_down(boundary):
            continue
        results = await asyncio.to_thread(collect, conn, boundary)
        log.info("collected %d bucket(s) at %s", len(results), boundary.isoformat())
        if on_results and results:
            await on_results(results)
