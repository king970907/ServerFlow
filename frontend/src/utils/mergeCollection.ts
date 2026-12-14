import type { CollectionResult, MetricsDataset } from '@/types'
import { inWindow } from './aggregate'

const overlaps = (a: { from: string; to: string }, b: { from: string; to: string }) =>
  Date.parse(a.from) < Date.parse(b.to) && Date.parse(a.to) > Date.parse(b.from)

/**
 * 把收集結果併入目前的資料（data-model 4.3）：以時間桶為單位整個取代，不是相加。
 * gaps 也一樣：先刪除和 from～to 重疊的，再加入新的。
 * keepFrom：比這個時間早的時間桶會被丟掉（只保留最近 24 小時）。
 */
export function mergeCollection(
  dataset: MetricsDataset,
  result: CollectionResult,
  keepFrom: string
): MetricsDataset {
  const replaced = { from: result.from, to: result.to }
  const keep = (start: string) =>
    !inWindow(start, replaced) && Date.parse(start) >= Date.parse(keepFrom)
  const to = Date.parse(result.to) > Date.parse(dataset.to) ? result.to : dataset.to
  return {
    bucketMinutes: dataset.bucketMinutes,
    from: keepFrom,
    to,
    nodeMetrics: [...dataset.nodeMetrics.filter((b) => keep(b.start)), ...result.nodeMetrics],
    errorCounts: [...dataset.errorCounts.filter((b) => keep(b.start)), ...result.errorCounts],
    gaps: [
      ...dataset.gaps.filter(
        (g) => !overlaps(g, replaced) && Date.parse(g.to) > Date.parse(keepFrom)
      ),
      ...result.gaps
    ]
  }
}
