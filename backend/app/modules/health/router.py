"""健康檢查：確認後端活著、資料庫可以連線。"""

from fastapi import APIRouter

from app.deps import DbConn

router = APIRouter(tags=["health"])


@router.get("/health")
def health(db: DbConn) -> dict[str, str]:
    db.execute("SELECT 1")
    return {"status": "ok"}
