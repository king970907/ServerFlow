"""
模擬每一筆請求經過哪些服務、各花多久、成功還是失敗，寫成 span（就像真實服務寫的 log）。
同一個時間桶每次產生的結果都一樣：亂數的種子由「時間桶 + 入口 + 第幾筆」決定。
"""

import random
import zlib
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from simulator import scenario as sc
from simulator.clock import BUCKET, in_window, iso, taipei_minutes
from simulator.topology import CALLS, ENTRIES, SERVICES, Node

# spans 資料表的一列：(request_id, span_id, parent_span_id, node_id, started_at,
#                    duration_ms, status_code, error_code, kind, message, peer_node_id)
SpanRow = tuple[
    str, str, str | None, str, str, int, int | None, str | None, str | None, str | None, str | None
]
HeartbeatRow = tuple[str, str]


@dataclass
class Batch:
    """一個時間桶要寫進資料庫的 span 與心跳。"""

    spans: list[SpanRow] = field(default_factory=list)
    heartbeats: list[HeartbeatRow] = field(default_factory=list)


@dataclass
class Result:
    """一段呼叫的結果，交給呼叫端決定要不要跟著失敗。"""

    end_ms: float
    status: int | None
    failed: bool  # 呼叫端要不要當成失敗（業務錯誤、被處理掉的錯誤都是 False）


def _rng(*parts: object) -> random.Random:
    # 不用 Python 內建的 hash()：每次執行結果不同；crc32 每次都一樣
    return random.Random(zlib.crc32(":".join(map(str, parts)).encode()))


def _fill(template: str, rng: random.Random, ms: int) -> str:
    """把訊息樣板換成實際的值：{ms} 耗時、{n} 數字、{id} 編號（R2 會再正規化回去）"""
    return template.format(ms=ms, n=rng.randint(10, 99), id=f"A-{rng.randint(1000, 9999)}")


def _latency(node: Node, at: datetime, rng: random.Random) -> int:
    base = sc.BASE_LATENCY_MS[node]
    for start, end, slow_node, slow_ms in sc.SLOW:
        if slow_node == node and in_window(at, start, end):
            base = slow_ms
    return max(1, round(base * rng.uniform(0.4, 1.0)))


def _offline_services(at: datetime) -> set[str]:
    return {service for start, end, service in sc.SOURCE_OFFLINE if in_window(at, start, end)}


class _Request:
    """一筆請求：從入口開始，依呼叫順序一路往下走。"""

    def __init__(self, entry: Node, at: datetime, rng: random.Random, forced: sc.Fault | None):
        self.at = at
        self.rng = rng
        self.forced = forced  # 指定一定會發生的錯誤（只發生一次的錯誤）
        self.request_id = f"{rng.getrandbits(48):012x}"
        self.rows: list[tuple[Node, SpanRow]] = []
        self.entry = entry

    def run(self) -> list[tuple[Node, SpanRow]]:
        self._visit(self.entry, None, 0.0)
        return self.rows

    def _fault(self, node: Node) -> sc.Fault | None:
        if self.forced and self.forced.node == node:
            return self.forced
        for fault in sc.FAULTS:
            if fault.node == node and in_window(self.at, fault.start, fault.end):
                if self.rng.random() < fault.rate:
                    return fault
        return None

    def _span(self, node, parent, start_ms, duration, status, code=None, kind=None, message=None):
        span_id = f"s{len(self.rows) + 1}"
        started = iso(self.at + timedelta(milliseconds=start_ms))
        row = (self.request_id, span_id, parent, node.id, started, int(duration),
               status, code, kind, message, None)  # fmt: skip
        self.rows.append((node, row))
        return span_id

    def _visit(self, node: Node, parent: str | None, start_ms: float) -> Result:
        fault = self._fault(node)
        index = len(self.rows)
        span_id = self._span(node, parent, start_ms, 0, 200)  # 先佔位，算完再補上結果

        def finish(duration, status, code=None, kind=None, message=None, failed=False, peer=None):
            row = (self.request_id, span_id, parent, node.id, self.rows[index][1][4],
                   int(duration), status, code, kind, message, peer)  # fmt: skip
            self.rows[index] = (node, row)
            return Result(start_ms + duration, status, failed)

        # 1. 這個節點自己出錯（不呼叫下游）
        if fault and fault.callee is None:
            duration = fault.duration_ms or _latency(node, self.at, self.rng)
            status, code = fault.status_code, fault.error_code
            if fault.fast_fail and self.rng.random() < fault.fast_fail[0]:
                _, duration, status, code = fault.fast_fail
            duration = max(1, round(duration * self.rng.uniform(0.95, 1.05)))
            message = _fill(fault.message, self.rng, duration)
            return finish(duration, status, code, fault.kind, message, not fault.handled_by_caller)

        # 2. 依序呼叫下游
        cursor = start_ms + 1
        for child in CALLS.get(node, []):
            if self.rng.random() >= sc.CALL_RATIO.get((node, child), 1.0):
                continue
            if fault and fault.callee == child:
                # 呼叫失敗：等不到回應，被呼叫端沒有留下 span
                waited = round(fault.duration_ms * self.rng.uniform(1.0, 1.05))
                cursor += waited
                message = _fill(fault.message, self.rng, waited)
                return finish(cursor - start_ms + 1, fault.status_code, fault.error_code,
                              fault.kind, message, True, child.id)  # fmt: skip
            result = self._visit(child, span_id, cursor)
            cursor = result.end_ms + 1
            if result.failed:
                # 下游失敗：自己也回錯誤，後面的呼叫不做了
                status = 502 if node in ENTRIES else 500
                message = f"{child.label} returned {result.status}"
                own = _latency(node, self.at, self.rng)
                return finish(cursor - start_ms + own, status, "DOWNSTREAM_FAILED",
                              None, message, True)  # fmt: skip

        own = _latency(node, self.at, self.rng)
        return finish(cursor - start_ms + own, 200)


def _request_count(entry: Node, bucket_start: datetime) -> int:
    for start, end, node in sc.NO_TRAFFIC:
        if node == entry and in_window(bucket_start, start, end):
            return 0
    hour = taipei_minutes(bucket_start) // 60
    noise = _rng("count", iso(bucket_start), entry.id).uniform(0.9, 1.1)
    return round(sc.ENTRY_REQUESTS[entry] * sc.HOURLY_TRAFFIC[hour] * noise)


def generate_bucket(bucket_start: datetime) -> Batch:
    """產生一個時間桶（5 分鐘）內所有請求的 span，以及每個服務的心跳。"""
    batch = Batch()
    offline = _offline_services(bucket_start)
    logs_lost = in_window(bucket_start, *sc.LOGS_LOST)
    one_off = [
        fault
        for clock, fault in sc.ONE_OFF
        if in_window(bucket_start, clock, clock[:3] + f"{int(clock[3:]) + 5:02d}")
    ]

    for entry in ENTRIES:
        for i in range(_request_count(entry, bucket_start)):
            rng = _rng(iso(bucket_start), entry.id, i)
            at = bucket_start + timedelta(seconds=rng.uniform(0, BUCKET.total_seconds() - 5))
            forced = one_off[0] if one_off and i == 0 and entry == ENTRIES[0] else None
            for node, row in _Request(entry, at, rng, forced).run():
                if logs_lost and at < bucket_start + timedelta(minutes=3):
                    continue  # M13：18:00–18:03 的 log 遺失
                if node.service in offline:
                    continue  # M14：這個服務斷線，不送 log
                batch.spans.append(row)

    for service in SERVICES:
        if service in offline:
            continue  # 斷線的服務也不送心跳
        for k in range(10):  # 每 30 秒一次
            batch.heartbeats.append((service, iso(bucket_start + timedelta(seconds=30 * k))))
    return batch
