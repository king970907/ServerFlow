import type { ErrorKind } from './errors'

/** 請求追蹤的挑選方式（rules.md 第 8 章） */
export type TracePick = 'representative' | 'slowest' | 'fastest'

/** 請求追蹤的統計摘要（data-model 5.1） */
export interface TraceSummary {
  errorGroupId: string
  from: string
  to: string
  count: number
  medianMs: number
  minMs: number
  maxMs: number
}

/** 一段呼叫（data-model 5.3） */
export interface TraceSpan {
  id: string
  /** 入口為 null */
  parentId: string | null
  nodeId: string
  /** 相對於 trace 開始的時間（毫秒） */
  startMs: number
  durationMs: number
  statusCode: number | null
  /** 成功時為 null；畫面在狀態碼旁用它顯示原因（例如「504 · 逾時」「503 · 拒絕」） */
  errorCode: string | null
  isError: boolean
  isOrigin: boolean
}

/** 挑出的一筆請求（data-model 5.2） */
export interface RequestTrace {
  requestId: string
  errorGroupId: string
  /** 從請求清單以 requestId 取得時為 null */
  pick: TracePick | null
  occurredAt: string
  totalMs: number
  spans: TraceSpan[]
}

/** 請求清單的排序：最慢、最快、依時間（匯出明細） */
export type RequestOrder = 'slowest' | 'fastest' | 'time'

/** 請求清單的一筆（data-model 5.5） */
export interface RequestListItem {
  requestId: string
  errorGroupId: string
  occurredAt: string
  durationMs: number
  /** 入口回給使用者的狀態碼 */
  entryStatusCode: number
  /** 錯誤來源那一段的耗時（呼叫失敗時為呼叫端那一段） */
  originDurationMs: number
  /** 錯誤來源那一段的狀態碼；沒有回應時為 null */
  statusCode: number | null
  /** 錯誤來源那一段的錯誤代碼 */
  errorCode: string
  /** 原始錯誤訊息（未正規化） */
  message: string
}

export type LogLevel = 'info' | 'warn' | 'error'

/** 最近的 log（data-model 5.4） */
export interface LogEntry {
  timestamp: string
  requestId: string
  service: string
  nodeId: string
  level: LogLevel
  statusCode: number | null
  errorCode: string
  kind: ErrorKind
  /** 原始錯誤訊息（未正規化） */
  message: string
}
