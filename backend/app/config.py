"""設定：只在這裡讀 .env。"""

from datetime import UTC, datetime
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    # .env 放在 backend/ 底下；沒有 .env 時用預設值
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    database_path: Path = BACKEND_DIR / "data" / "server-flow.db"
    # runbook（AI 分析的知識庫）；啟動時切段、建立全文索引
    knowledge_dir: Path = BACKEND_DIR / "knowledge"
    collect_interval_seconds: int = 300
    # 啟動時接上假服務（產生 24 小時資料、每 5 分鐘寫入）；測試時關掉
    simulate: bool = True
    # 展示模式：使用固定時間與獨立資料庫，不跑真實時間排程；由按鈕手動前進
    demo_mode: bool = False
    demo_now: datetime = datetime(2026, 12, 1, 5, 0, tzinfo=UTC)  # 台灣時間 13:00
    demo_database_path: Path = BACKEND_DIR / "data" / "server-flow-demo.db"
    # 金鑰由使用者自己填在 .env；空字串代表 AI 分析只回傳檢索結果
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-haiku-5-5"

    @field_validator("demo_now")
    @classmethod
    def demo_now_needs_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError("DEMO_NOW 要帶時區，例如 2026-12-01T05:00:00Z")
        return value.astimezone(UTC)

    @property
    def active_database_path(self) -> Path:
        """Demo 與正常模式使用不同檔案，API 和背景工作都經由這個屬性取得路徑。"""
        return self.demo_database_path if self.demo_mode else self.database_path


settings = Settings()
