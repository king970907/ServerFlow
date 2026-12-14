/** 節點在一個時間桶的數據（data-model 3.1） */
export interface NodeMetricBucket {
  nodeId: string
  /** 時間桶的開始時間（ISO 8601，UTC） */
  start: string
  requests: number
  /** 在這個節點回傳系統錯誤的請求數；同一個請求只算一次 */
  errors: number
  /** 請求數為 0 時為 null */
  p95Ms: number | null
}

/** 錯誤類型在一個時間桶的次數（data-model 3.2）；只記錄 count > 0 */
export interface ErrorCountBucket {
  errorGroupId: string
  start: string
  count: number
}

export type DataGapReason = 'collector_offline' | 'source_offline'

/** 沒有資料的時段（data-model 3.4）；和 0 不同 */
export interface DataGap {
  from: string
  /** 不含 */
  to: string
  /** null 代表所有服務 */
  service: string | null
  reason: DataGapReason
}

/** 一整段時間的數據（data-model 3.3） */
export interface MetricsDataset {
  bucketMinutes: number
  from: string
  to: string
  nodeMetrics: NodeMetricBucket[]
  errorCounts: ErrorCountBucket[]
  gaps: DataGap[]
}

/** 每次收集推送的資料（data-model 4.1）：格式同 MetricsDataset，多了收集時間與是否補收 */
export interface CollectionResult extends MetricsDataset {
  collectedAt: string
  isBackfill: boolean
}

/** 一段時間（ISO 8601，UTC）；to 不含。用於時間範圍、長條、選取時段 */
export interface TimeWindow {
  from: string
  to: string
}
