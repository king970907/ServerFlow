"""
把一個時間桶內的請求算成統計（純函式，不碰資料庫）：
- 每個節點的 requests、errors（R3.7：同一個請求只算一次）、p95
- 每個錯誤類型的次數、每一次對應的請求
"""

import json
import math
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from app.collector.rules import (
    Origin,
    Span,
    category,
    error_kind,
    find_origins,
    group_id,
    is_error,
    normalize,
)  # fmt: skip


@dataclass
class GroupDef:
    """錯誤類型的定義（error_groups 的一列）。"""

    id: str
    location_type: str
    node_id: str | None
    caller_id: str | None
    callee_id: str | None
    message: str
    error_code: str
    status_code: int | None
    kind: str
    category: str
    path: str  # JSON：[{nodeId, statusCode, message}]


@dataclass
class BucketStats:
    node_metrics: dict[str, tuple[int, int, int | None]] = field(default_factory=dict)
    groups: dict[str, GroupDef] = field(default_factory=dict)
    counts: Counter = field(default_factory=Counter)
    occurrences: list[tuple[str, str, str]] = field(default_factory=list)  # 錯誤類型, 請求, 時間


def p95(durations: list[int]) -> int | None:
    """第 95 百分位（nearest-rank）：排序後取第 ceil(0.95 × n) 個；沒有資料時為 None。"""
    if not durations:
        return None
    ordered = sorted(durations)
    return ordered[math.ceil(0.95 * len(ordered)) - 1]


def _group_def(origin: Origin, node_kinds: dict[str, str]) -> GroupDef:
    loc = origin.location
    steps = [
        {"nodeId": s.node_id, "statusCode": s.status_code, "message": normalize(s.message or "")}
        for s in origin.path
    ]
    return GroupDef(
        id=group_id(origin),
        location_type=loc.type,
        node_id=loc.node_id,
        caller_id=loc.caller_id,
        callee_id=loc.callee_id,
        message=normalize(origin.span.message or ""),
        error_code=origin.span.error_code or "UNKNOWN",
        # 呼叫失敗：被呼叫端沒有回應，錯誤類型沒有狀態碼（data-model 2.1）
        status_code=None if loc.type == "call" else origin.span.status_code,
        kind=error_kind(origin.span),
        category=category(origin, node_kinds),
        path=json.dumps(steps, ensure_ascii=False),
    )


def compute(
    requests: dict[str, list[Span]], node_ids: list[str], node_kinds: dict[str, str]
) -> BucketStats:
    stats = BucketStats()
    durations: dict[str, list[int]] = defaultdict(list)
    seen: dict[str, set[str]] = defaultdict(set)
    failed: dict[str, set[str]] = defaultdict(set)
    code_votes: dict[str, Counter] = defaultdict(Counter)

    for request_id, spans in requests.items():
        for s in spans:
            durations[s.node_id].append(s.duration_ms)
            seen[s.node_id].add(request_id)
            if is_error(s):
                failed[s.node_id].add(request_id)  # set：同一個請求只算一次
        for origin in find_origins(spans):
            gid = group_id(origin)
            if gid not in stats.groups:
                stats.groups[gid] = _group_def(origin, node_kinds)
            code_votes[gid][(origin.span.error_code, origin.span.status_code)] += 1
            stats.counts[gid] += 1
            stats.occurrences.append((gid, request_id, origin.span.started_at))

    # 同一個錯誤類型可能有不同的錯誤代碼（例如逾時裡有幾筆是連線池滿了）：取最多的那一種
    for gid, votes in code_votes.items():
        (code, status), _ = votes.most_common(1)[0]
        group = stats.groups[gid]
        group.error_code = code or "UNKNOWN"
        if group.location_type == "node":
            group.status_code = status

    for node_id in node_ids:
        stats.node_metrics[node_id] = (
            len(seen[node_id]),
            len(failed[node_id]),
            p95(durations[node_id]),
        )
    return stats
