"""
請求追蹤的挑選與排序（docs/rules/rules.md 第 8 章）。純函式，方便測試。
耗時一律用整筆請求的總耗時（入口那一段）。同分時，較晚發生的在前。
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Req:
    request_id: str
    occurred_at: str
    total_ms: int


def median(values: list[int]) -> int:
    """中位數：偶數筆時取中間兩筆的平均（rules R8）。"""
    ordered = sorted(values)
    mid = len(ordered) // 2
    return ordered[mid] if len(ordered) % 2 else round((ordered[mid - 1] + ordered[mid]) / 2)


def pick(requests: list[Req], how: str) -> Req:
    """代表性：最接近中位數；最慢：最長；最快：最短。"""
    mid = median([r.total_ms for r in requests])
    score = {
        "slowest": lambda r: -r.total_ms,
        "fastest": lambda r: r.total_ms,
        "representative": lambda r: abs(r.total_ms - mid),
    }[how]
    # 先依時間由晚到早排，再依分數穩定排序：同分時較晚的會留在前面
    by_latest = sorted(requests, key=lambda r: r.occurred_at, reverse=True)
    return min(by_latest, key=score)


def order(requests: list[Req], how: str) -> list[Req]:
    """請求清單：最慢由長到短、最快由短到長（同分時較晚的在前）；time 依時間由早到晚。"""
    if how == "time":
        return sorted(requests, key=lambda r: r.occurred_at)
    by_latest = sorted(requests, key=lambda r: r.occurred_at, reverse=True)
    if how == "slowest":
        return sorted(by_latest, key=lambda r: -r.total_ms)
    return sorted(by_latest, key=lambda r: r.total_ms)
