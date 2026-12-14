"""GET /api/stream：SSE（Server-Sent Events），每次收集完成推送一筆 CollectionResult。"""

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Header, Request
from fastapi.responses import StreamingResponse

from app.modules.stream.broadcaster import Broadcaster, Result

router = APIRouter(tags=["stream"])

PING_SECONDS = 30


def format_event(result: Result) -> str:
    """SSE 的格式：每個欄位一行，事件之間空一行。"""
    return f"id: {result['to']}\nevent: collection\ndata: {json.dumps(result)}\n\n"


async def event_stream(
    broadcaster: Broadcaster, last_event_id: str | None, is_disconnected, ping: float = PING_SECONDS
) -> AsyncIterator[str]:
    queue = broadcaster.subscribe()
    try:
        for result in broadcaster.since(last_event_id):  # 先補送漏掉的
            yield format_event(result)
        idle = 0.0
        while not await is_disconnected():
            try:
                # 每秒醒來一次檢查連線，瀏覽器關掉時才能很快結束（不用等到下一次 ping）
                result = await asyncio.wait_for(queue.get(), timeout=min(1.0, ping))
                idle = 0.0
                yield format_event(result)
            except TimeoutError:
                idle += min(1.0, ping)
                if idle >= ping:
                    idle = 0.0
                    yield ": ping\n\n"  # 註解行：讓連線保持活著，瀏覽器會忽略
    finally:
        broadcaster.unsubscribe(queue)


@router.get("/stream", summary="收集結果（SSE）")
async def stream(
    request: Request,
    last_event_id: Annotated[str | None, Header(alias="Last-Event-ID")] = None,
) -> StreamingResponse:
    return StreamingResponse(
        event_stream(request.app.state.broadcaster, last_event_id, request.is_disconnected),
        media_type="text/event-stream",
        # 不要快取、不要被中間的 proxy 緩衝，事件才會即時送到
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
