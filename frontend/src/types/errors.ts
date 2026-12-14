/**
 * 錯誤種類（rules.md 第 1 章）。
 * 只有 system 與 network 算錯誤（合稱「系統錯誤」）：形成錯誤來源、影響嚴重度、計入通知。
 */
export type ErrorKind = 'system' | 'network' | 'business' | 'client'

/** 錯誤分類（rules.md 第 4 章） */
export type ErrorCategory =
  'database' | 'cache' | 'thirdParty' | 'timeout' | 'codeError' | 'uncategorized'

/** 泡泡的嚴重度（rules.md 6.2） */
export type Severity = 'error' | 'warning' | 'business'

/** 錯誤來源的位置：節點，或一次呼叫（data-model 2.2） */
export type ErrorLocation =
  { type: 'node'; nodeId: string } | { type: 'call'; callerId: string; calleeId: string }

/** 傳播路徑的一步（data-model 2.3） */
export interface PropagationStep {
  nodeId: string
  statusCode: number | null
  /** 這個節點記錄的錯誤訊息（正規化後） */
  message: string
}

/**
 * 錯誤類型（data-model 2.1）：一個錯誤來源上、往同一個方向傳播的一種錯誤。
 * 識別 = location + message + propagationPath 經過的節點。
 */
export interface ErrorGroup {
  id: string
  location: ErrorLocation
  /** 正規化後的錯誤訊息 */
  message: string
  errorCode: string
  /** 呼叫失敗、沒有收到回應時為 null */
  statusCode: number | null
  kind: ErrorKind
  category: ErrorCategory
  /** 實際回報錯誤的節點，直到入口。位置為節點時 [0] 是錯誤來源；位置為呼叫時 [0] 是呼叫端（受影響） */
  propagationPath: PropagationStep[]
}

export const ERROR_KIND_META: Record<ErrorKind, { label: string; isError: boolean }> = {
  system: { label: '服務錯誤', isError: true },
  network: { label: '呼叫失敗', isError: true },
  business: { label: '業務錯誤', isError: false },
  client: { label: '用戶端錯誤', isError: false }
}

export const ERROR_CATEGORY_LABEL: Record<ErrorCategory, string> = {
  database: '資料庫',
  cache: '快取',
  thirdParty: '第三方',
  timeout: '逾時',
  codeError: '程式錯誤',
  uncategorized: '未分類'
}

/** color 對應 Nuxt UI 的語意色；icon 為 Iconify 名稱（顏色一定搭配圖示） */
export const SEVERITY_META: Record<
  Severity,
  { label: string; color: 'error' | 'warning' | 'neutral'; icon: string }
> = {
  error: { label: '錯誤', color: 'error', icon: 'i-lucide-circle-alert' },
  warning: { label: '警告', color: 'warning', icon: 'i-lucide-triangle-alert' },
  business: { label: '業務', color: 'neutral', icon: 'i-lucide-briefcase' }
}
