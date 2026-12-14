"""Demo 狀態與手動前進；正常模式回傳 404。"""

import asyncio
from datetime import datetime
from typing import Protocol

from fastapi import APIRouter, HTTPException, Request

from app.modules.demo.schemas import DemoStatus
from app.modules.stream.broadcaster import Result
from app.shared.time import iso

router = APIRouter(tags=["demo"])


class DemoRuntime(Protocol):
    now: datetime

    def advance(self) -> list[Result]: ...


def _runtime(request: Request) -> DemoRuntime:
    runtime = getattr(request.app.state, "demo_runtime", None)
    if runtime is None:
        raise HTTPException(404, "Demo 模式未開啟")
    return runtime


def _status(runtime: DemoRuntime) -> DemoStatus:
    return DemoStatus(now=iso(runtime.now))


@router.get("/demo/status", response_model=DemoStatus, summary="Demo 模式狀態")
def status(request: Request) -> DemoStatus:
    return _status(_runtime(request))


@router.post("/demo/advance", response_model=DemoStatus, summary="Demo 時間前進 5 分鐘")
async def advance(request: Request) -> DemoStatus:
    runtime = _runtime(request)
    async with request.app.state.demo_lock:
        results = await asyncio.to_thread(runtime.advance)
        request.app.state.broadcaster.publish(results)
        return _status(runtime)
