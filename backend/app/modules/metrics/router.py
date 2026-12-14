from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from app.deps import DbConn
from app.modules.metrics.schemas import MetricsDataset
from app.modules.metrics.service import get_metrics
from app.shared.time import window_params

router = APIRouter(tags=["metrics"])


@router.get("/metrics", response_model=MetricsDataset, summary="時間桶（BDD F5）")
def metrics(
    db: DbConn,
    from_: Annotated[datetime | None, Query(alias="from")] = None,
    to: Annotated[datetime | None, Query()] = None,
) -> MetricsDataset:
    # 兩個都沒給：最近 24 小時；有給就照共通規則驗證
    if from_ is None and to is None:
        return get_metrics(db, None, None)
    if from_ is None or to is None:
        raise HTTPException(422, "from 和 to 要一起給")
    window = window_params(from_, to)
    return get_metrics(db, window.start, window.end)
