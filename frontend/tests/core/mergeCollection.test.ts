import { describe, expect, it } from 'vitest'
import type { CollectionResult, MetricsDataset } from '@/types'
import { mergeCollection } from '@/utils/mergeCollection'

const T = (hm: string) => `2026-11-27T${hm}:00.000Z`

const base: MetricsDataset = {
  bucketMinutes: 5,
  from: T('09:00'),
  to: T('10:05'),
  nodeMetrics: [
    { nodeId: 'a', start: T('09:00'), requests: 50, errors: 0, p95Ms: 10 },
    { nodeId: 'a', start: T('10:00'), requests: 0, errors: 0, p95Ms: null }
  ],
  errorCounts: [{ errorGroupId: 'g', start: T('10:00'), count: 9 }],
  gaps: [{ from: T('10:00'), to: T('10:05'), service: null, reason: 'collector_offline' }]
}

const backfill: CollectionResult = {
  collectedAt: T('10:10'),
  isBackfill: true,
  bucketMinutes: 5,
  from: T('10:00'),
  to: T('10:05'),
  nodeMetrics: [{ nodeId: 'a', start: T('10:00'), requests: 120, errors: 0, p95Ms: 30 }],
  errorCounts: [],
  gaps: [{ from: T('10:00'), to: T('10:03'), service: null, reason: 'collector_offline' }]
}

describe('收集結果的合併（data-model 4.3）', () => {
  it('同一個時間桶整個取代，不是相加；消失的錯誤次數也一起移除', () => {
    const merged = mergeCollection(base, backfill, T('09:00'))
    expect(merged.nodeMetrics.filter((b) => b.start === T('10:00'))).toEqual(backfill.nodeMetrics)
    expect(merged.errorCounts).toEqual([])
  })

  it('重疊的 gap 被新的取代（18:00–18:05 縮小為 18:00–18:03 的情境）', () => {
    expect(mergeCollection(base, backfill, T('09:00')).gaps).toEqual(backfill.gaps)
  })

  it('其他時間桶不受影響；比 keepFrom 早的時間桶被丟掉', () => {
    expect(mergeCollection(base, backfill, T('09:00')).nodeMetrics).toHaveLength(2)
    expect(mergeCollection(base, backfill, T('09:30')).nodeMetrics).toHaveLength(1)
  })
})
