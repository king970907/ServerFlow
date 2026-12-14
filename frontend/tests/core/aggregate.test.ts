import { describe, expect, it } from 'vitest'
import type { DataGap, NodeMetricBucket } from '@/types'
import {
  gapServicesIn,
  hasGap,
  isBucketMissing,
  summarizeGaps,
  sumNodeMetrics
} from '@/utils/aggregate'

const bucket = (
  start: string,
  requests: number,
  errors: number,
  p95Ms: number | null
): NodeMetricBucket => ({
  nodeId: 'n',
  start,
  requests,
  errors,
  p95Ms
})
const gap = (from: string, to: string, service: string | null = null): DataGap => ({
  from: `2026-11-27T${from}:00Z`,
  to: `2026-11-27T${to}:00Z`,
  service,
  reason: 'collector_offline'
})
const window = (from: string, to: string) => ({
  from: `2026-11-27T${from}:00Z`,
  to: `2026-11-27T${to}:00Z`
})
const SERVICES = ['gateway', 'auth', 'order', 'payment', 'inventory']

describe('R5.2 加總方式', () => {
  it('R5.2 錯誤率是總和相除，不是平均：10 個請求 5 錯、1,000 個請求 10 錯 → 1.5%', () => {
    const total = sumNodeMetrics([bucket('03:00', 10, 5, 30), bucket('14:00', 1000, 10, 40)])
    expect(total.errorRate).toBeCloseTo(15 / 1010)
    expect(total.errorRate).toBeLessThan(0.02)
  })

  it('R5.2 p95 取最大值，null 不列入', () => {
    expect(
      sumNodeMetrics([bucket('a', 1, 0, 30), bucket('b', 0, 0, null), bucket('c', 1, 0, 3021)])
        .p95Ms
    ).toBe(3021)
  })

  it('R5.2 所有時間桶的 p95 都是 null 時，合計為 null', () => {
    expect(sumNodeMetrics([bucket('a', 0, 0, null), bucket('b', 0, 0, null)]).p95Ms).toBeNull()
  })

  it('R5.2 請求數總和為 0 時，錯誤率為 0（不是 NaN）', () => {
    expect(sumNodeMetrics([bucket('a', 0, 0, null)]).errorRate).toBe(0)
  })
})

describe('R5.3 沒有資料的時段', () => {
  it('R5.3 18:00 的時間桶在 gap 18:00～18:05 內，標示「沒有資料」，不是 0', () => {
    expect(isBucketMissing('2026-11-27T18:00:00Z', [gap('18:00', '18:05')])).toBe(true)
    expect(isBucketMissing('2026-11-27T18:05:00Z', [gap('18:00', '18:05')])).toBe(false)
  })

  it('R5.3 選取時段 18:00～19:00、gap 18:00～18:03 → 資料不完整', () => {
    expect(hasGap(window('18:00', '19:00'), [gap('18:00', '18:03')])).toBe(true)
  })

  it('R5.3 選取時段 17:00～18:00、gap 18:00～18:03 → 不算資料不完整（gap 的結束時間不含）', () => {
    expect(hasGap(window('17:00', '18:00'), [gap('18:00', '18:03')])).toBe(false)
  })

  it('R5.3 只有 inventory 有 gap 時，只標示 inventory', () => {
    expect(
      gapServicesIn(window('21:00', '22:00'), [gap('21:00', '21:10', 'inventory')], SERVICES)
    ).toEqual(['inventory'])
  })

  it('同一時段全部服務與收集程式斷線時合成一筆', () => {
    const gaps: DataGap[] = [
      ...SERVICES.map((service) => ({
        ...gap('09:10', '09:15', service),
        reason: 'source_offline' as const
      })),
      gap('09:10', '09:15')
    ]
    expect(summarizeGaps(window('09:00', '10:00'), gaps, SERVICES)).toEqual([
      {
        from: '2026-11-27T09:10:00Z',
        to: '2026-11-27T09:15:00Z',
        services: SERVICES,
        allServices: true,
        collectorOffline: true
      }
    ])
  })

  it('條件相同的連續缺口會合併成一段', () => {
    const gaps: DataGap[] = [
      { ...gap('09:10', '09:15', 'inventory'), reason: 'source_offline' },
      { ...gap('09:15', '09:20', 'inventory'), reason: 'source_offline' }
    ]
    expect(summarizeGaps(window('09:00', '10:00'), gaps, SERVICES)).toEqual([
      {
        from: '2026-11-27T09:10:00Z',
        to: '2026-11-27T09:20:00Z',
        services: ['inventory'],
        allServices: false,
        collectorOffline: false
      }
    ])
  })
})
