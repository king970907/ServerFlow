import { SEVERITY_ERROR_RATE } from '@/constants/thresholds'
import type {
  CollectionResult,
  ErrorCategory,
  ErrorGroup,
  ErrorLocation,
  Severity,
  TimeWindow
} from '@/types'
import { ERROR_KIND_META } from '@/types'
import { errorCountsIn, errorRate, type NodeTotals } from './aggregate'
import { impactedRequests, locationKey } from './propagation'

export interface BubbleFilter {
  /** 打開「顯示業務錯誤」 */
  showBusiness: boolean
  /** 只計算這些分類的系統錯誤；null 代表全部 */
  categories: Set<ErrorCategory> | null
}

export const DEFAULT_BUBBLE_FILTER: BubbleFilter = { showBusiness: false, categories: null }

export interface BubbleGroup {
  group: ErrorGroup
  count: number
  impacted: number
}

export interface Bubble {
  key: string
  location: ErrorLocation
  severity: Severity
  /** 泡泡數字：有系統錯誤時只算系統錯誤；只有業務錯誤時才算業務錯誤（rules.md 6.1） */
  count: number
  systemCount: number
  businessCount: number
  /** 系統錯誤 ÷ 分母的請求數（節點用自己；呼叫用呼叫端） */
  errorRate: number
  requests: number
  /** 影響的請求數（rules.md 6.5） */
  impacted: number
  /** 彈窗列出的錯誤類型：系統錯誤在前（依次數由多到少），業務錯誤在後 */
  groups: BubbleGroup[]
}

const isSystem = (group: ErrorGroup) => ERROR_KIND_META[group.kind].isError

/** 錯誤率的分母節點（rules.md 6.2） */
export function denominatorNodeId(location: ErrorLocation): string {
  return location.type === 'node' ? location.nodeId : location.callerId
}

/** 嚴重度（rules.md 6.2）；沒有要顯示的錯誤時為 null（不顯示泡泡） */
export function severityOf(
  systemCount: number,
  requests: number,
  businessCount: number,
  showBusiness: boolean
): Severity | null {
  if (systemCount > 0)
    return errorRate(systemCount, requests) >= SEVERITY_ERROR_RATE ? 'error' : 'warning'
  if (businessCount > 0 && showBusiness) return 'business'
  return null
}

/**
 * 依選取時段的次數與請求數，算出每個錯誤來源位置的泡泡（rules.md 6.1、6.2、6.5）。
 * counts：時段內每個錯誤類型的次數；nodeTotals：時段內每個節點的加總。
 */
export function buildBubbles(
  groups: readonly ErrorGroup[],
  counts: Map<string, number>,
  nodeTotals: Map<string, NodeTotals>,
  entries: Set<string>,
  filter: BubbleFilter = DEFAULT_BUBBLE_FILTER
): Bubble[] {
  const byLocation = new Map<string, { location: ErrorLocation; items: BubbleGroup[] }>()

  for (const group of groups) {
    const count = counts.get(group.id) ?? 0
    if (count === 0) continue
    if (isSystem(group)) {
      if (filter.categories && !filter.categories.has(group.category)) continue
    } else if (group.kind !== 'business' || !filter.showBusiness) {
      continue
    }
    const key = locationKey(group.location)
    const entry = byLocation.get(key) ?? { location: group.location, items: [] }
    entry.items.push({
      group,
      count,
      impacted: isSystem(group) ? impactedRequests(group, count, entries) : 0
    })
    byLocation.set(key, entry)
  }

  const bubbles: Bubble[] = []
  for (const [key, { location, items }] of byLocation) {
    const systemCount = items.filter((i) => isSystem(i.group)).reduce((t, i) => t + i.count, 0)
    const businessCount = items.filter((i) => !isSystem(i.group)).reduce((t, i) => t + i.count, 0)
    const requests = nodeTotals.get(denominatorNodeId(location))?.requests ?? 0
    const severity = severityOf(systemCount, requests, businessCount, filter.showBusiness)
    if (!severity) continue
    items.sort((a, b) => Number(isSystem(b.group)) - Number(isSystem(a.group)) || b.count - a.count)
    bubbles.push({
      key,
      location,
      severity,
      count: systemCount > 0 ? systemCount : businessCount,
      systemCount,
      businessCount,
      errorRate: errorRate(systemCount, requests),
      requests,
      impacted: items.reduce((t, i) => t + i.impacted, 0),
      groups: items
    })
  }
  return sortByImpact(bubbles)
}

/** 依影響的請求數由多到少；相同時依次數由多到少（rules.md 6.5） */
export function sortByImpact<T extends { impacted: number; count: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => b.impacted - a.impacted || b.count - a.count)
}

/** 泡泡數字縮寫（rules.md 6.1）：999 → 999、1,000 → 1k、1,250 → 1.3k */
export function formatCount(n: number): string {
  if (n < 1000) return String(n)
  return `${Math.round(n / 100) / 10}k`
}

/**
 * 泡泡旁的「+N」（rules.md 6.4）：最新一次收集中，每個位置的系統錯誤次數。
 * 只在選取時段包含最新一次收集的時段時回傳；N 為 0 的位置不列出。
 */
export function latestIncrements(
  latest: CollectionResult | null,
  selected: TimeWindow,
  groups: ErrorGroup[]
): Map<string, number> {
  const result = new Map<string, number>()
  if (!latest) return result
  const contains =
    Date.parse(latest.from) >= Date.parse(selected.from) &&
    Date.parse(latest.to) <= Date.parse(selected.to)
  if (!contains) return result
  const counts = errorCountsIn(latest.errorCounts, latest)
  for (const group of groups) {
    const count = counts.get(group.id) ?? 0
    if (count === 0 || !isSystem(group)) continue
    const key = locationKey(group.location)
    result.set(key, (result.get(key) ?? 0) + count)
  }
  return result
}
