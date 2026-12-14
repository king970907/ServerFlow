import { SEVERITY_ERROR_RATE } from '@/constants/thresholds'
import type {
  AppNotification,
  CollectionResult,
  ErrorGroup,
  MetricsDataset,
  TimeWindow
} from '@/types'
import { ERROR_KIND_META } from '@/types'
import {
  errorCountsIn,
  errorRate,
  gapServicesIn,
  hasGap,
  nodeTotalsIn,
  type NodeTotals
} from './aggregate'
import { buildBubbles } from './bubbles'
import { locationKey } from './propagation'

export interface OverviewCards {
  /** 系統錯誤（system + network）次數總和 */
  systemErrors: number
  /** 有系統錯誤的位置數 */
  sources: number
  /** 入口節點 errors 總和 ÷ 入口節點 requests 總和 */
  impactRatio: number
  /** 業務錯誤次數總和 */
  businessErrors: number
}

/** 影響的請求比例：用入口節點的 errors，避免同一個請求被算兩次（rules.md 7.1） */
export function impactRatio(nodeTotals: Map<string, NodeTotals>, entries: Set<string>): number {
  let errors = 0
  let requests = 0
  for (const id of entries) {
    errors += nodeTotals.get(id)?.errors ?? 0
    requests += nodeTotals.get(id)?.requests ?? 0
  }
  return errorRate(errors, requests)
}

/** 數字卡片（rules.md 7.1）；用戶端錯誤（限流、請求格式錯誤）兩邊都不算 */
export function overviewCards(
  groups: readonly ErrorGroup[],
  counts: Map<string, number>,
  nodeTotals: Map<string, NodeTotals>,
  entries: Set<string>
): OverviewCards {
  let systemErrors = 0
  let businessErrors = 0
  const sources = new Set<string>()
  for (const group of groups) {
    const count = counts.get(group.id) ?? 0
    if (count === 0) continue
    if (ERROR_KIND_META[group.kind].isError) {
      systemErrors += count
      sources.add(locationKey(group.location))
    } else if (group.kind === 'business') {
      businessErrors += count
    }
  }
  return {
    systemErrors,
    sources: sources.size,
    impactRatio: impactRatio(nodeTotals, entries),
    businessErrors
  }
}

export interface ChartBar {
  window: TimeWindow
  systemErrors: number
  businessErrors: number
  impactRatio: number
  /** 影響的請求比例 ≥ 5%，以錯誤色標示（rules.md 7.2） */
  isAnomaly: boolean
  /** 和 gap 重疊，資料不完整（rules.md 5.3） */
  hasGap: boolean
}

/** 圖表的一根長條（rules.md 7.2）：堆疊系統錯誤與業務錯誤 */
export function chartBar(
  window: TimeWindow,
  data: MetricsDataset,
  groups: ErrorGroup[],
  entries: Set<string>
): ChartBar {
  const cards = overviewCards(
    groups,
    errorCountsIn(data.errorCounts, window),
    nodeTotalsIn(data.nodeMetrics, window),
    entries
  )
  return {
    window,
    systemErrors: cards.systemErrors,
    businessErrors: cards.businessErrors,
    impactRatio: cards.impactRatio,
    isAnomaly: cards.impactRatio >= SEVERITY_ERROR_RATE,
    hasGap: hasGap(window, data.gaps)
  }
}

/** 收集通知的摘要（rules.md 7.3）：以收集結果的 from～to 計算，建立後不變 */
export function buildNotification(
  id: string,
  result: CollectionResult,
  groups: readonly ErrorGroup[],
  allServices: string[]
): AppNotification {
  const bubbles = buildBubbles(
    groups,
    errorCountsIn(result.errorCounts, result),
    nodeTotalsIn(result.nodeMetrics, result),
    new Set()
  )
  const severity = bubbles.some((b) => b.severity === 'error')
    ? 'error'
    : bubbles.some((b) => b.severity === 'warning')
      ? 'warning'
      : 'none'
  return {
    id,
    collectedAt: result.collectedAt,
    from: result.from,
    to: result.to,
    errorCount: bubbles.reduce((t, b) => t + b.systemCount, 0),
    sourceCount: bubbles.length,
    severity,
    gapServices: gapServicesIn(result, result.gaps, allServices),
    isBackfill: result.isBackfill,
    read: false
  }
}
