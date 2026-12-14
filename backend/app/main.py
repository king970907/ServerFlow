"""建立 FastAPI app：啟動時開資料庫、建立資料表、接上假服務，掛上路由。"""

import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.collector.service import collect_due
from app.config import settings
from app.db import connect, init_schema, reset_demo_database
from app.modules.analysis.retriever import index_knowledge
from app.modules.analysis.router import router as analysis_router
from app.modules.demo.router import router as demo_router
from app.modules.errors.router import router as errors_router
from app.modules.health.router import router as health_router
from app.modules.metrics.router import router as metrics_router
from app.modules.stream.broadcaster import Broadcaster
from app.modules.stream.router import router as stream_router
from app.modules.topology.router import router as topology_router

# 用 uvicorn 的 logger，啟動時的訊息才會和 uvicorn 的 log 一起印出來
log = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    if settings.demo_mode:
        reset_demo_database(settings.database_path, settings.demo_database_path)

    # 這個連線只給背景的假服務與收集程式用（它們一個接一個執行）
    # API 每個請求有自己的連線（deps.py）
    app.state.db = connect()
    init_schema(app.state.db)
    chunks = index_knowledge(app.state.db, settings.knowledge_dir)  # runbook → 全文索引
    log.info("knowledge indexed: %d chunks", chunks)
    app.state.broadcaster = Broadcaster()
    app.state.demo_runtime = None
    app.state.demo_lock = asyncio.Lock()

    task = None
    if settings.demo_mode:
        # 固定時間、固定資料；不啟動 run_forever，只有 Demo API 會讓時間前進。
        from simulator.runner import DemoSession

        app.state.demo_runtime = DemoSession(app.state.db, collect_due, settings.demo_now)
        written = await asyncio.to_thread(app.state.demo_runtime.seed)
        log.info("demo seeded %d buckets; now=%s", written, settings.demo_now.isoformat())
    elif settings.simulate:
        # demo 用的接線：只有 main.py 可以碰假服務，平台的模組（modules、collector）不可以
        from simulator.runner import backfill, run_forever

        written = await asyncio.to_thread(backfill, app.state.db, collect_due)
        log.info("simulator backfilled %d buckets", written)

        async def publish(results):
            app.state.broadcaster.publish(results)  # 收集完成 → 推送給所有連線中的瀏覽器

        task = asyncio.create_task(run_forever(app.state.db, collect_due, publish))

    yield

    if task:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
    app.state.db.close()


app = FastAPI(title="Server Flow API", version="0.1.0", lifespan=lifespan)

# 所有 API 都在 /api 底下；前端的 vite dev server 會把 /api 轉發到這裡（不用處理 CORS）
for router in (
    health_router, topology_router, metrics_router, errors_router, stream_router, analysis_router,
    demo_router,
):  # fmt: skip
    app.include_router(router, prefix="/api")
