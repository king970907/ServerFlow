"""data-model 第 3 章。"""

from typing import Literal

from pydantic import Field

from app.shared.schemas import CamelModel


class NodeMetricBucket(CamelModel):
    node_id: str
    start: str
    requests: int
    errors: int
    p95_ms: int | None


class ErrorCountBucket(CamelModel):
    error_group_id: str
    start: str
    count: int


class DataGap(CamelModel):
    # from 是 Python 的保留字：欄位叫 from_，JSON 輸出成 from
    from_: str = Field(alias="from")
    to: str
    service: str | None
    reason: Literal["collector_offline", "source_offline"]


class MetricsDataset(CamelModel):
    bucket_minutes: int
    from_: str = Field(alias="from")
    to: str
    node_metrics: list[NodeMetricBucket]
    error_counts: list[ErrorCountBucket]
    gaps: list[DataGap]
