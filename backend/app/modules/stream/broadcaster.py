"""
收集結果的廣播（docs/spec/backend.md 7.5）：
- 每個連上 /api/stream 的瀏覽器有自己的佇列；收集完成時，把結果放進每個佇列
- 保留最近的結果，瀏覽器重新連線時，依 Last-Event-ID 補送漏掉的
"""

import asyncio
from collections import deque
from typing import Any

Result = dict[str, Any]


class Broadcaster:
    def __init__(self, keep: int = 300) -> None:
        self._subscribers: set[asyncio.Queue[Result]] = set()
        # 最近的結果（約一天份）；deque 滿了會自動丟掉最舊的
        self._history: deque[Result] = deque(maxlen=keep)

    def publish(self, results: list[Result]) -> None:
        for result in results:
            self._history.append(result)
            for queue in self._subscribers:
                queue.put_nowait(result)

    def since(self, last_event_id: str | None) -> list[Result]:
        """瀏覽器上次收到的是 last_event_id（CollectionResult 的 to），回傳之後的結果。"""
        if not last_event_id:
            return []
        ids = [r["to"] for r in self._history]
        if last_event_id not in ids:
            return []  # 太舊或不認得：不補送，瀏覽器重新整理時會用 REST 拿完整資料
        return list(self._history)[ids.index(last_event_id) + 1 :]

    def subscribe(self) -> asyncio.Queue[Result]:
        queue: asyncio.Queue[Result] = asyncio.Queue()
        self._subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue[Result]) -> None:
        self._subscribers.discard(queue)
