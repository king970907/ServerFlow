-- 資料表（docs/spec/backend.md 第 4 章）
-- 時間一律存 UTC 的 ISO 8601 字串（例如 2026-11-28T06:10:00.000Z），字串排序就是時間排序
-- IF NOT EXISTS：重複執行也不會出錯

-- ── 服務註冊：假服務啟動時寫入（就像服務向平台註冊自己）──

CREATE TABLE IF NOT EXISTS services (
  name        TEXT PRIMARY KEY,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nodes (
  id      TEXT PRIMARY KEY,
  label   TEXT NOT NULL,
  service TEXT NOT NULL REFERENCES services(name),
  kind    TEXT NOT NULL CHECK (kind IN ('api', 'database', 'cache', 'external'))
);

-- 誰呼叫誰（DAG：一個節點可以有多個呼叫端）
CREATE TABLE IF NOT EXISTS node_parents (
  node_id   TEXT NOT NULL REFERENCES nodes(id),
  parent_id TEXT NOT NULL REFERENCES nodes(id),
  PRIMARY KEY (node_id, parent_id)
);

-- ── 原始 log：假服務寫入，收集程式讀取 ──

-- 一筆請求有多段 span；parent_span_id 為 NULL 的是入口那一段
CREATE TABLE IF NOT EXISTS spans (
  request_id     TEXT    NOT NULL,
  span_id        TEXT    NOT NULL,
  parent_span_id TEXT,
  node_id        TEXT    NOT NULL,
  started_at     TEXT    NOT NULL,
  duration_ms    INTEGER NOT NULL,
  status_code    INTEGER,          -- NULL：沒有回應
  error_code     TEXT,             -- 成功時為 NULL
  kind           TEXT,             -- 服務在 log 標示的錯誤種類；可能沒有標（R1）
  message        TEXT,             -- 原始錯誤訊息（未正規化）
  peer_node_id   TEXT,             -- 呼叫失敗時：等不到回應的下游（OpenTelemetry 的 peer.service）
  PRIMARY KEY (request_id, span_id)
);
CREATE INDEX IF NOT EXISTS idx_spans_started_at ON spans(started_at);

-- 每個服務每 30 秒一筆「我還活著」，用來判斷來源斷線
CREATE TABLE IF NOT EXISTS heartbeats (
  service TEXT NOT NULL,
  beat_at TEXT NOT NULL,
  PRIMARY KEY (service, beat_at)
);

-- ── 收集程式寫入（第 3 段）──

CREATE TABLE IF NOT EXISTS error_groups (
  id            TEXT PRIMARY KEY,
  location_type TEXT NOT NULL CHECK (location_type IN ('node', 'call')),
  node_id       TEXT,              -- location_type = node
  caller_id     TEXT,              -- location_type = call
  callee_id     TEXT,
  message       TEXT NOT NULL,     -- 正規化後的訊息
  error_code    TEXT NOT NULL,
  status_code   INTEGER,
  kind          TEXT NOT NULL,
  category      TEXT NOT NULL,
  path          TEXT NOT NULL      -- 傳播路徑（JSON 陣列）
);

-- 每一次錯誤對應的請求（請求追蹤、請求清單、log 用）
CREATE TABLE IF NOT EXISTS error_occurrences (
  error_group_id TEXT NOT NULL REFERENCES error_groups(id),
  request_id     TEXT NOT NULL,
  occurred_at    TEXT NOT NULL,
  PRIMARY KEY (error_group_id, request_id)
);
CREATE INDEX IF NOT EXISTS idx_occurrences_time ON error_occurrences(error_group_id, occurred_at);

CREATE TABLE IF NOT EXISTS node_metric_buckets (
  node_id  TEXT    NOT NULL,
  start    TEXT    NOT NULL,
  requests INTEGER NOT NULL,
  errors   INTEGER NOT NULL,
  p95_ms   INTEGER,                -- 請求數為 0 時為 NULL
  PRIMARY KEY (node_id, start)
);

CREATE TABLE IF NOT EXISTS error_count_buckets (
  error_group_id TEXT    NOT NULL,
  start          TEXT    NOT NULL,
  count          INTEGER NOT NULL,
  PRIMARY KEY (error_group_id, start)
);

CREATE TABLE IF NOT EXISTS data_gaps (
  "from"  TEXT NOT NULL,           -- from、to 是 SQL 保留字，要加引號
  "to"    TEXT NOT NULL,
  service TEXT,                    -- NULL：所有服務
  reason  TEXT NOT NULL CHECK (reason IN ('collector_offline', 'source_offline'))
);

CREATE TABLE IF NOT EXISTS collector_runs (
  ran_at       TEXT    NOT NULL,
  bucket_start TEXT    NOT NULL,
  is_backfill  INTEGER NOT NULL    -- SQLite 沒有 boolean，用 0／1
);

-- ── AI 分析（第 6 段）──

-- runbook 依「## 標題」切成段落；每次啟動時從 knowledge/*.md 重建
CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id       INTEGER PRIMARY KEY,
  doc      TEXT NOT NULL,          -- 檔名，例如 database-timeout.md
  title    TEXT NOT NULL,          -- 段落標題
  keywords TEXT NOT NULL,          -- 文件開頭的「適用：」那一行（錯誤代碼、節點…）
  content  TEXT NOT NULL
);

-- 全文索引：內容存在 knowledge_chunks，這裡只存索引（external content）
-- trigram：每 3 個字切一段，中文不用另外斷詞也能搜尋
CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
  title, keywords, content,
  content='knowledge_chunks', content_rowid='id', tokenize='trigram'
);

-- 只存 generated；保留 7 天（不跟著 24 小時的監控資料刪除）
CREATE TABLE IF NOT EXISTS analyses (
  error_group_id TEXT NOT NULL,
  "from"         TEXT NOT NULL,
  "to"           TEXT NOT NULL,
  created_at     TEXT NOT NULL,    -- 分析的時間：取最近一次、刪除超過 7 天的
  result         TEXT NOT NULL,    -- Analysis（JSON）
  PRIMARY KEY (error_group_id, "from", "to")
);
CREATE INDEX IF NOT EXISTS idx_analyses_latest ON analyses(error_group_id, created_at);
