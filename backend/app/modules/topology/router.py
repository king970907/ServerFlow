from fastapi import APIRouter

from app.deps import DbConn
from app.modules.topology.schemas import Topology
from app.modules.topology.service import get_topology

router = APIRouter(tags=["topology"])


@router.get("/topology", response_model=Topology, summary="服務拓撲（BDD F1）")
def topology(db: DbConn) -> Topology:
    return get_topology(db)
