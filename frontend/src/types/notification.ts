/** 收集通知（data-model 6.1）：每收到一次收集結果新增一則，摘要建立時算好、之後不變 */
export interface AppNotification {
  id: string
  collectedAt: string
  from: string
  to: string
  /** system + network 錯誤次數總和 */
  errorCount: number
  /** 有系統錯誤的錯誤來源數 */
  sourceCount: number
  severity: 'error' | 'warning' | 'none'
  /** 沒有資料的服務 */
  gapServices: string[]
  isBackfill: boolean
  read: boolean
}
