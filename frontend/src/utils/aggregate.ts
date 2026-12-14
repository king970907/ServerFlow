import { BUCKET_MINUTES } from '@/constants/thresholds'
import type { DataGap, ErrorCountBucket, NodeMetricBucket, TimeWindow } from '@/types'

const BUCKET_MS = BUCKET_MINUTES * 60_000

/** 時間桶的開始時間是否在時段內（to 不含） */
export function inWindow(start: string, window: TimeWindow): boolean {
  const t = Date.parse(start)
  return t >= Date.parse(window.from) && t < Date.parse(window.to)
}

/** 錯誤率；請求數為 0 時為 0（不是 NaN） */
export function errorRate(errors: number, requests: number): number {
  return requests > 0 ? errors / requests : 0
}

export interface NodeTotals {
  requests: number
  errors: number
  errorRate: number
  /** 各時間桶 p95 的最大值；都沒有時為 null */
  p95Ms: number | null
}

/**
 * 加總時間桶（rules.md 5.2）：請求數、錯誤次數相加；
 * 錯誤率 = 錯誤總和 ÷ 請求總和（不是平均）；p95 取最大值（null 不列入）。
 */
export function sumNodeMetrics(buckets: NodeMetricBucket[]): NodeTotals {
  let requests = 0
  let errors = 0
  let p95Ms: number | null = null
  for (const bucket of buckets) {
    requests += bucket.requests
    errors += bucket.errors
    if (bucket.p95Ms !== null) p95Ms = p95Ms === null ? bucket.p95Ms : Math.max(p95Ms, bucket.p95Ms)
  }
  return { requests, errors, errorRate: errorRate(errors, requests), p95Ms }
}

/** 時段內每個節點的加總 */
export function nodeTotalsIn(
  metrics: NodeMetricBucket[],
  window: TimeWindow
): Map<string, NodeTotals> {
  const byNode = new Map<string, NodeMetricBucket[]>()
  for (const bucket of metrics) {
    if (!inWindow(bucket.start, window)) continue
    const list = byNode.get(bucket.nodeId) ?? []
    list.push(bucket)
    byNode.set(bucket.nodeId, list)
  }
  return new Map([...byNode].map(([nodeId, list]) => [nodeId, sumNodeMetrics(list)]))
}

/** 時段內每個錯誤類型的次數 */
export function errorCountsIn(counts: ErrorCountBucket[], window: TimeWindow): Map<string, number> {
  const result = new Map<string, number>()
  for (const bucket of counts) {
    if (!inWindow(bucket.start, window)) continue
    result.set(bucket.errorGroupId, (result.get(bucket.errorGroupId) ?? 0) + bucket.count)
  }
  return result
}

const overlaps = (a: TimeWindow, b: TimeWindow) =>
  Date.parse(a.from) < Date.parse(b.to) && Date.parse(a.to) > Date.parse(b.from)

export interface GapSummary extends TimeWindow {
  services: string[]
  allServices: boolean
  collectorOffline: boolean
}

/**
 * 給畫面顯示的 gap 摘要：同一時段的服務合成一筆，條件相同的連續時段再接起來。
 * 例如 5 個服務在 03:00～03:15 都沒資料，只顯示一行「全部服務 03:00～03:15」。
 */
export function summarizeGaps(
  window: TimeWindow,
  gaps: DataGap[],
  allServices: string[]
): GapSummary[] {
  const byWindow = new Map<
    string,
    { from: string; to: string; services: Set<string>; collectorOffline: boolean }
  >()

  for (const gap of gaps) {
    if (!overlaps(window, gap)) continue
    const key = `${gap.from}>${gap.to}`
    const row = byWindow.get(key) ?? {
      from: gap.from,
      to: gap.to,
      services: new Set<string>(),
      collectorOffline: false
    }
    if (gap.reason === 'collector_offline') row.collectorOffline = true
    else if (gap.service === null) allServices.forEach((service) => row.services.add(service))
    else row.services.add(gap.service)
    byWindow.set(key, row)
  }

  const rows = [...byWindow.values()]
    .sort((a, b) => Date.parse(a.from) - Date.parse(b.from))
    .map((row) => {
      const services = allServices.filter((service) => row.services.has(service))
      return {
        from: row.from,
        to: row.to,
        services,
        allServices: allServices.length > 0 && services.length === allServices.length,
        collectorOffline: row.collectorOffline
      }
    })

  const merged: GapSummary[] = []
  for (const row of rows) {
    const previous = merged.at(-1)
    const sameServices = previous?.services.join('|') === row.services.join('|')
    if (
      previous &&
      previous.to === row.from &&
      sameServices &&
      previous.collectorOffline === row.collectorOffline
    ) {
      previous.to = row.to
    } else {
      merged.push({ ...row })
    }
  }
  return merged
}

/** 選取時段是否和任何 gap 重疊（rules.md 5.3）：重疊時顯示「資料不完整」；gap 的結束時間不含 */
export function hasGap(window: TimeWindow, gaps: DataGap[]): boolean {
  return gaps.some((gap) => overlaps(window, gap))
}

/** 時段內沒有資料的服務；gap 的 service 為 null 時代表所有服務 */
export function gapServicesIn(
  window: TimeWindow,
  gaps: DataGap[],
  allServices: string[]
): string[] {
  const services = new Set<string>()
  for (const gap of gaps) {
    if (!overlaps(window, gap)) continue
    if (gap.service === null) allServices.forEach((s) => services.add(s))
    else services.add(gap.service)
  }
  return allServices.filter((s) => services.has(s))
}

/**
 * 時間桶是否完全在 gap 內（rules.md 5.3）：是的話不計入加總，也不當成 0。
 * service 不指定時，只看涵蓋所有服務的 gap。
 */
export function isBucketMissing(
  start: string,
  gaps: DataGap[],
  service: string | null = null
): boolean {
  const from = Date.parse(start)
  const to = from + BUCKET_MS
  return gaps.some(
    (gap) =>
      (gap.service === null || gap.service === service) &&
      Date.parse(gap.from) <= from &&
      Date.parse(gap.to) >= to
  )
}
