"""AI 分析的 API（docs/spec/backend.md 7.11）。"""

from fastapi import APIRouter, HTTPException

from app.deps import DbConn
from app.modules.analysis import service
from app.modules.analysis.schemas import Analysis
from app.shared.time import TimeWindow

router = APIRouter(tags=["analysis"])


# POST：會產生新的結果並存起來，也可能呼叫外部的 LLM，不是單純讀取
# 用 def（不是 async def）：呼叫 Claude 要等幾秒，放在執行緒池裡不會卡住其他請求
@router.get(
    "/errors/{group_id}/analysis/latest", response_model=Analysis | None, summary="最近一次的分析"
)
def latest(db: DbConn, group_id: str) -> Analysis | None:
    try:
        return service.latest(db, group_id)
    except service.NotFound as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/errors/{group_id}/analysis", response_model=Analysis, summary="AI 分析")
def analysis(db: DbConn, group_id: str, window: TimeWindow, refresh: bool = False) -> Analysis:
    try:
        return service.analyze(db, group_id, window, refresh)
    except service.NotFound as exc:
        raise HTTPException(404, str(exc)) from exc
    except service.RetrievalFailed as exc:
        raise HTTPException(503, str(exc)) from exc
