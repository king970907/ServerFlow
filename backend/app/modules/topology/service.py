import sqlite3

from app.modules.topology import repository as repo
from app.modules.topology.schemas import ServiceInfo, ServiceNode, Topology


def get_topology(conn: sqlite3.Connection) -> Topology:
    return Topology(
        services=[
            ServiceInfo(name=r["name"], description=r["description"]) for r in repo.services(conn)
        ],
        nodes=[
            ServiceNode(
                id=r["id"],
                parents=sorted(r["parents"].split(",")) if r["parents"] else [],
                label=r["label"],
                service=r["service"],
                kind=r["kind"],
            )
            for r in repo.nodes(conn)
        ],
    )


def node_service(conn: sqlite3.Connection) -> dict[str, str]:
    """節點 id → 所屬服務（給其他模組用）。"""
    return {n.id: n.service for n in get_topology(conn).nodes}
