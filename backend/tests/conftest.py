"""測試共用的設定：每個測試用一個暫存的 SQLite 檔，不會動到真正的資料庫。"""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app


@pytest.fixture
def client(tmp_path, monkeypatch) -> Iterator[TestClient]:
    monkeypatch.setattr(settings, "database_path", tmp_path / "test.db")
    monkeypatch.setattr(settings, "simulate", False)  # 不產生 24 小時資料，測試才會快
    monkeypatch.setattr(settings, "demo_mode", False)
    # 就算 .env 填了金鑰，測試也不可以真的呼叫 Claude（花錢、結果不固定）
    monkeypatch.setattr(settings, "anthropic_api_key", "")
    # with：會執行 lifespan 的啟動與關閉
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def seeded(client):
    """有資料的 client：假服務寫入台灣時間 14:00–14:30，收集程式處理完。"""
    from datetime import UTC, datetime, timedelta

    from app.collector.service import collect_due
    from simulator.clock import TAIPEI
    from simulator.writer import register_services, write_bucket

    db = client.app.state.db
    register_services(db)
    start = datetime(2026, 11, 28, 14, 0, tzinfo=TAIPEI).astimezone(UTC)
    for i in range(6):
        bucket = start + timedelta(minutes=5 * i)
        write_bucket(db, bucket)
        collect_due(db, bucket + timedelta(minutes=5))
    return client
