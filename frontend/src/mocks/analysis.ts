import type { Analysis, AnalysisSource, ErrorGroup, TimeWindow } from '@/types'

/**
 * 假資料模式的 AI 分析：前端沒有 runbook 與 LLM，只回「檢索結果」。
 * 依錯誤種類與分類對應到後端 knowledge/ 的文件（內容是摘錄，完整的在後端）。
 */
const SOURCES: Record<string, AnalysisSource> = {
  database: {
    doc: 'database-timeout.md',
    title: '判斷是哪一種逾時',
    excerpt:
      '先看請求追蹤的耗時分布。大部分請求等到逾時上限才失敗，代表查詢本身太慢或被鎖住；一部分請求在 0.2 秒內就被拒絕，代表連線池已經用完…'
  },
  thirdParty: {
    doc: 'third-party-provider.md',
    title: '確認是對方的問題',
    excerpt:
      '先查看第三方的狀態頁或公告，確認是否有維護或事故。比對錯誤開始的時間點：如果只有我們呼叫它的那一段出錯，就是外部依賴的問題…'
  },
  timeout: {
    doc: 'call-timeout.md',
    title: '什麼是呼叫逾時',
    excerpt:
      '呼叫端等不到下游的回應，在逾時上限到達時自己放棄，所以被呼叫端沒有留下紀錄。常見原因：下游服務過載或卡住、網路不穩…'
  },
  cache: {
    doc: 'cache-unavailable.md',
    title: '確認快取狀態',
    excerpt:
      '檢查 redis 是否重啟、記憶體是否用滿、連線數是否達到上限。connection reset by peer 代表連線被對方關閉…'
  },
  codeError: {
    doc: 'code-error.md',
    title: '找出觸發條件',
    excerpt:
      '程式錯誤通常在特定輸入下才會發生。從範例 log 找出原始訊息與 request_id，查看同一筆請求的輸入資料…'
  },
  client: {
    doc: 'client-errors.md',
    title: '用戶端錯誤不是系統故障',
    excerpt:
      '4xx 代表請求本身有問題或超過使用限制，服務是正常運作的。先確認次數是否突然增加，以及集中在哪些用戶端或版本…'
  },
  business: {
    doc: 'business-errors.md',
    title: '業務錯誤不是故障',
    excerpt:
      '業務錯誤代表規則正確地拒絕了這次操作，例如發卡銀行拒絕刷卡、庫存不足。服務本身是正常的…'
  }
}

export function buildMockAnalysis(group: ErrorGroup | undefined, window: TimeWindow): Analysis {
  const key =
    group && (group.kind === 'client' || group.kind === 'business') ? group.kind : group?.category
  const source = key ? SOURCES[key] : undefined
  return {
    status: 'retrieval_only',
    summary: '',
    steps: [],
    sources: source ? [source] : [],
    from: window.from,
    to: window.to,
    createdAt: new Date().toISOString()
  }
}
