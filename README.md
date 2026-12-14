# Server Flow

服務監控與錯誤分析儀表板。用**服務拓撲**呈現呼叫關係，自動判定**錯誤是從哪裡開始、傳到了哪裡**，點開可以看請求追蹤（瀑布圖）與 **AI 分析（RAG）**。

> A service-monitoring dashboard. It collects request traces every 5 minutes, finds where each error started and how it spread, pushes updates over SSE, and uses RAG (runbooks + Claude) to suggest causes and troubleshooting steps.

## 功能

| 功能 | 說明 |
|---|---|
| 服務拓撲 | 區域 = 服務，節點 = API 或依賴（DB、快取、外部 API）；只有**錯誤來源**顯示泡泡，數字是次數、顏色是嚴重度 |
| 錯誤來源與傳播路徑 | 從同一個請求的呼叫樹判定：哪一段先出錯、往上影響了誰、使用者有沒有收到錯誤 |
| 請求追蹤 | 統計摘要、最慢／最快 10 筆、瀑布圖；從耗時分布看出不同的失敗方式（例如逾時 vs. 連線池滿） |
| 即時更新 | 每 5 分鐘收集一次，SSE 推送；斷線重連自動補送漏掉的結果；資料遺失的時段標示「沒有資料」，不當成 0 |
| AI 分析（RAG） | 檢索 runbook → 交給 Claude 產生原因與排查步驟，並列出引用的段落；沒有金鑰或失敗時只回檢索結果 |
| 匯出 | 概覽與請求明細匯出成 CSV |

## 架構

```mermaid
flowchart LR
  subgraph sim["simulator/（被監控的電商系統，模擬）"]
    S[照劇本產生請求]
  end
  subgraph app["app/（監控平台）"]
    C[收集程式<br/>每 5 分鐘<br/>判定規則 R1–R4]
    API[REST API]
    SSE[SSE 推送]
    RAG[AI 分析<br/>FTS5 檢索 + Claude]
  end
  DB[(SQLite)]
  KB[/knowledge/*.md<br/>runbook/]
  FE[前端<br/>Vue 3 + Vue Flow]

  S -- span、心跳 --> DB
  DB --> C -- 時間桶、錯誤類型、gap --> DB
  C -- 收集結果 --> SSE --> FE
  DB --> API --> FE
  KB --> RAG
  DB --> RAG --> API
```

**被監控的服務是模擬的，從收集程式開始都是真的處理流程。** 模擬服務只寫入原始的 span（每一段呼叫的耗時、狀態碼、訊息）和心跳；錯誤來源、傳播路徑、分類全部由平台從 span 判定。真實環境把模擬服務換成 OpenTelemetry，平台不用改。

## 技術選擇

| 項目 | 選擇 | 為什麼 |
|---|---|---|
| 前端框架 | Vue 3 ＋ TypeScript ＋ Pinia | 熟悉、型別安全；store 用 setup 寫法 |
| 拓撲圖 | Vue Flow ＋ dagre | 節點、連線、群組（服務區域）都能客製；dagre 自動排版 |
| UI／圖表 | Nuxt UI 4 ＋ Tailwind 4、ECharts | 元件完整、主題用 token 統一管理 |
| 後端 | FastAPI ＋ Pydantic | 型別即驗證、自動產生 OpenAPI 文件；`async` 適合 SSE |
| 資料庫 | SQLite（WAL）＋ 原生 SQL | demo 不用另外架資料庫；SQL 寫在 repository，換 PostgreSQL 只改這層 |
| 即時推送 | SSE | 只需要後端往前端推；走一般 HTTP，瀏覽器內建重連與 `Last-Event-ID` |
| 檢索 | SQLite FTS5（trigram） | 查詢多是錯誤代碼、節點名稱這種精確的詞，關鍵字搜尋就很準，不用另外的向量資料庫 |
| LLM | Claude（Haiku 5.5）structured output | 回傳固定格式的 JSON；小模型便宜又快，一次約 $0.001 |
| 套件管理 | npm、uv | uv ＝ Python 版的 npm，鎖定版本、自動建立虛擬環境 |

## 設計重點

- **錯誤來源判定**：同一個請求的 span 排成呼叫樹，出錯而且下游都沒出錯的那一段就是來源；呼叫逾時時被呼叫端沒有紀錄，來源記在「這一次呼叫」上（`docs/rules/rules.md` R3）
- **收集可以重跑**：同一個時間桶收到兩次是**整個取代**，不是相加；收集程式當機恢復後，先處理最新的、再補收漏掉的
- **沒有資料 ≠ 0**：服務沒送心跳、log 遺失的時段記成 gap，畫面標示「沒有資料」
- **前後端用合約開發**：`docs/spec/data-model.md` 定義格式，前端先用假資料開發；用 `VITE_DATA_SOURCE` 切換假資料／API，後端出問題時可以馬上切回假資料展示
- **AI 分析可以降級**：LLM 失敗時仍回 runbook 段落；結果存在後端 7 天、團隊共用；log 內容當成不可信的資料，避免 prompt injection

## 專案結構

```
frontend/   Vue 3 前端
backend/
├── app/         監控平台：collector（收集程式）、modules（API：topology、metrics、errors、stream、analysis）
├── simulator/   模擬的電商系統（只有 app/main.py 可以接上它）
├── knowledge/   runbook（AI 分析的知識庫）
└── tests/
docs/       需求（BDD）、後端規格、資料格式、判定規則、模擬情境
```

## 需要先安裝

| 工具 | 版本 | 確認指令 |
|---|---|---|
| Node.js | 24 以上 | `node --version` |
| Python | 3.12 以上（uv 會自動安裝） | — |
| [uv](https://docs.astral.sh/uv/) | 最新版 | `uv --version` |

## 第一次設定

```bash
cd frontend && npm ci
```

```bash
cd backend && uv sync
```

```bash
cp backend/.env.example backend/.env
```

`backend/.env` 裡的 `ANTHROPIC_API_KEY` 要自己填（AI 分析用）。**不填也能跑**，AI 分析會改成只顯示檢索到的 runbook 段落。`.env` 不會進 git。

## 啟動

開兩個終端機：

```bash
cd backend && uv run uvicorn app.main:app --reload --port 8000 --timeout-graceful-shutdown 3
```

```bash
cd frontend && npm run dev
```

打開 `http://localhost:5173`。後端第一次啟動約 10 秒（產生並收集最近 24 小時的資料）。前端的 `/api` 由 vite 轉發到 `localhost:8000`，不用處理 CORS。

**前端要用後端的資料**：建立 `frontend/.env.local`，內容是 `VITE_DATA_SOURCE=api`，再重新啟動前端。沒有這個檔案時，前端用自己的假資料（不用開後端）。

後端的 API 文件：`http://localhost:8000/docs`

## 可重現展示模式

展示模式使用固定的台灣時間 2026/12/1 13:00 和獨立的 `server-flow-demo.db`。每次啟動都會重建相同的前 24 小時資料，而且不會跟著電腦時間自動前進：

```bash
cd backend
DEMO_MODE=true uv run uvicorn app.main:app --port 8000 --timeout-graceful-shutdown 3
```

前端仍使用 `VITE_DATA_SOURCE=api`。概況面板會顯示「展示模式」與固定時間；按「下一個 5 分鐘」後，後端會真的產生 Span、執行 Collector、寫入 SQLite，再透過 SSE 更新畫面與通知。

Demo 資料庫和正常的 `server-flow.db` 分開；後端會拒絕兩者設定成相同路徑。展示時不加 `--reload`，避免修改檔案造成 Demo 重建。

## 測試與檢查

| 範圍 | 數量 | 內容 |
|---|---|---|
| 後端 | 88 | 判定規則（R1–R4、R8–R9）、收集流程、每支 API、SSE、並行請求、AI 分析（不呼叫真的 LLM） |
| 前端 | 130 | 嚴重度、泡泡、聚合、時間範圍、拓撲排版、Demo 控制、匯出、store；規則追蹤（每條 ★ 規則都要有測試） |

```bash
cd backend && uv run pytest && uv run ruff check . && uv run ruff format --check .
```

```bash
cd frontend && npm test && npm run typecheck && npm run lint
```

## 注意事項

- 資料是模擬的：產生最近 24 小時的資料，之後每 5 分鐘收集一次（跟著真實時間走，不加速）。劇本每天固定時間發生故障，例如 14:00–14:20 payments_db 逾時、18:05 收集程式當機、21:00–21:10 inventory 斷線
- 後端的資料庫在 `backend/data/`，刪掉這個資料夾就會重新產生
- 後端的啟動指令要加 `--timeout-graceful-shutdown 3`：開著的 SSE 連線不會自己結束，不加的話 `--reload` 會一直卡住
- 已知限制與之後的優化方向：`docs/requirements/dashboard.md` 第 7 章
