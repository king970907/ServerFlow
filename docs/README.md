# 技術文件

| 文件 | 內容 |
|---|---|
| [儀表板需求](requirements/dashboard.md) | 功能、操作情境與已知限制 |
| [資料模型](spec/data-model.md) | 前後端的資料合約與範例 |
| [後端規格](spec/backend.md) | 資料表、收集流程、API 和 AI 分析 |
| [判定規則](rules/rules.md) | 錯誤來源、傳播路徑與彙整規則。標記 ★ 的核心規則對應到測試 |
| [模擬情境](mock/mock-scenario.md) | 假資料的故障情境與邊界條件 |

前端測試會對照判定規則中的 R 編號和模擬情境中的 M 編號。後端測試以原始 span 驗證收集與判定邏輯，也涵蓋 API、SSE 和 AI 分析。
