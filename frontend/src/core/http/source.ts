import type {
  Analysis,
  CollectionResult,
  DemoStatus,
  ErrorGroup,
  LogEntry,
  MetricsDataset,
  RequestListItem,
  RequestOrder,
  RequestTrace,
  TimeWindow,
  Topology,
  TraceSummary,
  TracePick
} from '@/types'

/**
 * 資料來源：假資料與後端 API 都實作這個介面，store 只認得它。
 * dataset：目前畫面上的資料。假資料要靠它算請求追蹤；API 用不到。
 */
export interface MonitorSource {
  load(): Promise<{ topology: Topology; groups: ErrorGroup[]; dataset: MetricsDataset }>
  /** 後端不是 Demo 模式（或使用前端 mock）時為 null。 */
  demoStatus(): Promise<DemoStatus | null>
  /** Demo 虛擬時間前進 5 分鐘；資料本身由 SSE 傳入。 */
  advanceDemo(): Promise<DemoStatus>
  errorGroups(): Promise<ErrorGroup[]>
  summary(
    groupId: string,
    window: TimeWindow,
    dataset: MetricsDataset
  ): Promise<TraceSummary | null>
  trace(
    groupId: string,
    pick: TracePick,
    window: TimeWindow,
    dataset: MetricsDataset
  ): Promise<RequestTrace | null>
  traceById(
    groupId: string,
    requestId: string,
    window: TimeWindow,
    dataset: MetricsDataset
  ): Promise<RequestTrace | null>
  requests(
    groupId: string,
    order: RequestOrder,
    limit: number,
    window: TimeWindow,
    dataset: MetricsDataset
  ): Promise<RequestListItem[]>
  logs(groupId: string, window: TimeWindow, dataset: MetricsDataset): Promise<LogEntry[]>
  /** AI 分析；refresh 為 true 時不用存起來的結果（後端 7.11） */
  analyze(groupId: string, window: TimeWindow, refresh: boolean): Promise<Analysis>
  /** 最近一次的 AI 分析（任何時段）；沒有時為 null（後端 7.11a） */
  latestAnalysis(groupId: string): Promise<Analysis | null>
  /** 收集結果：每 5 分鐘一筆。回傳停止函式 */
  subscribe(onResult: (result: CollectionResult) => void): () => void
}
