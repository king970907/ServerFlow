"""時間工具：劇本用台灣時間的「時:分」，資料庫存 UTC。"""

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

TAIPEI = ZoneInfo("Asia/Taipei")
BUCKET = timedelta(minutes=5)


def minutes_of_day(clock: str) -> int:
    """'14:20' → 860；'24:00' → 1440"""
    hour, minute = clock.split(":")
    return int(hour) * 60 + int(minute)


def taipei_minutes(at: datetime) -> int:
    local = at.astimezone(TAIPEI)
    return local.hour * 60 + local.minute


def in_window(at: datetime, start: str, end: str) -> bool:
    """at（台灣時間）是否落在 start ≤ 時:分 < end"""
    return minutes_of_day(start) <= taipei_minutes(at) < minutes_of_day(end)


def floor_to_bucket(at: datetime) -> datetime:
    """往下對齊到 5 分鐘：15:27 → 15:25"""
    seconds = int(at.timestamp()) // 300 * 300
    return datetime.fromtimestamp(seconds, UTC)


def iso(at: datetime) -> str:
    """資料庫的時間格式：2026-11-28T06:10:00.000Z（字串排序就是時間排序）"""
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{at.microsecond // 1000:03d}Z"
