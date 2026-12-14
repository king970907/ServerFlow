"""所有 API 回傳的 Pydantic 模型都繼承 CamelModel：Python 用 snake_case，JSON 用 camelCase。"""

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    # error_group_id → errorGroupId（data-model 的欄位名稱）
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
