"""時間參數（docs/spec/backend.md 7.0）：from 包含、to 不含；from 要早於 to；最多 24 小時。"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Query

MAX_RANGE = timedelta(hours=24)


def iso(at: datetime) -> str:
    """資料庫與 API 的時間格式：2026-11-28T06:10:00.000Z"""
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{at.microsecond // 1000:03d}Z"


@dataclass(frozen=True)
class Window:
    start: str  # 已經轉成資料庫的格式，可以直接拿來比較
    end: str


def window_params(
    from_: Annotated[datetime, Query(alias="from", description="開始（包含），ISO 8601")],
    to: Annotated[datetime, Query(description="結束（不含），ISO 8601")],
) -> Window:
    # FastAPI 會先把字串轉成 datetime；格式錯誤時自動回 422
    if from_.tzinfo is None or to.tzinfo is None:
        raise HTTPException(422, "時間要帶時區，例如 2026-11-28T06:00:00Z")
    if from_ >= to:
        raise HTTPException(422, "from 必須早於 to")
    if to - from_ > MAX_RANGE:
        raise HTTPException(422, "時間範圍最多 24 小時")
    return Window(iso(from_), iso(to))


# 路由只要寫 window: TimeWindow，就會拿到驗證過的時段
TimeWindow = Annotated[Window, Depends(window_params)]
