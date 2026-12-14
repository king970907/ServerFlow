"""data-model 5.6 Analysis。"""

from typing import Literal

from pydantic import BaseModel, Field

from app.shared.schemas import CamelModel


class AnalysisSource(CamelModel):
    doc: str  # runbook 檔名
    title: str  # 段落標題
    excerpt: str  # 段落內容摘錄


class Analysis(CamelModel):
    status: Literal["generated", "retrieval_only"]
    summary: str  # retrieval_only 時為空字串
    steps: list[str]  # retrieval_only 時為 []
    sources: list[AnalysisSource]  # 依相關度排序
    from_: str = Field(alias="from")  # 分析時段
    to: str
    created_at: str  # 分析的時間


class LlmAnswer(BaseModel):
    """要求 Claude 回傳的格式（structured output）。不是 API 的回傳格式，所以不用 CamelModel。"""

    summary: str
    steps: list[str]
    cited_sources: list[int]  # 引用了哪幾段（提示裡的編號，從 1 開始）
