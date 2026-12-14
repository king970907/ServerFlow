"""SSE 的測試：推送、補送（Last-Event-ID）、ping（docs/spec/backend.md 7.5）。"""

import asyncio
import json

from app.modules.stream.broadcaster import Broadcaster
from app.modules.stream.router import event_stream, format_event


def result(to: str) -> dict:
    return {"to": to, "from": "x", "isBackfill": False}


async def take(stream, n: int) -> list[str]:
    out = []
    async for chunk in stream:
        out.append(chunk)
        if len(out) == n:
            break
    return out


def never_disconnected():
    async def check():
        return False

    return check


def test_event_format_uses_to_as_the_event_id():
    text = format_event(result("2026-11-28T06:15:00.000Z"))
    assert text.startswith("id: 2026-11-28T06:15:00.000Z\nevent: collection\ndata: ")
    assert text.endswith("\n\n")
    assert json.loads(text.split("data: ")[1])["to"] == "2026-11-28T06:15:00.000Z"


def test_published_results_reach_connected_browsers():
    async def scenario():
        broadcaster = Broadcaster()
        stream = event_stream(broadcaster, None, never_disconnected(), ping=5)
        task = asyncio.create_task(take(stream, 1))
        await asyncio.sleep(0)  # 讓串流先訂閱
        broadcaster.publish([result("t1")])
        return await task

    [event] = asyncio.run(scenario())
    assert event.startswith("id: t1")


def test_reconnect_with_last_event_id_replays_missed_results():
    broadcaster = Broadcaster()
    broadcaster.publish([result("t1"), result("t2"), result("t3")])
    assert [r["to"] for r in broadcaster.since("t1")] == ["t2", "t3"]
    assert broadcaster.since("unknown") == []
    assert broadcaster.since(None) == []

    events = asyncio.run(take(event_stream(broadcaster, "t2", never_disconnected(), ping=5), 1))
    assert events[0].startswith("id: t3")


def test_sends_a_ping_when_nothing_happens():
    events = asyncio.run(
        take(event_stream(Broadcaster(), None, never_disconnected(), ping=0.01), 1)
    )
    assert events == [": ping\n\n"]
