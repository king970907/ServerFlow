"""data-model 第 1 章。"""

from typing import Literal

from app.shared.schemas import CamelModel


class ServiceInfo(CamelModel):
    name: str
    description: str


class ServiceNode(CamelModel):
    id: str
    parents: list[str]
    label: str
    service: str
    kind: Literal["api", "database", "cache", "external"]


class Topology(CamelModel):
    services: list[ServiceInfo]
    nodes: list[ServiceNode]
