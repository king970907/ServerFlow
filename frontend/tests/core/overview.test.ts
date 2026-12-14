import { describe, expect, it } from 'vitest'
import type { CollectionResult, MetricsDataset } from '@/types'
import { buildNotification, chartBar, overviewCards } from '@/utils/overview'
import { ENTRIES, group, metric, node, totals } from './fixtures'

const SERVICES = ['gateway', 'auth', 'order', 'payment', 'inventory']
const START = '2026-11-27T06:10:00Z'
const HOUR = { from: '2026-11-27T06:00:00Z', to: '2026-11-27T07:00:00Z' }

const pay = group('pay', node('paydb'), ['paydb', 'charge', 'create', 'checkout'])
const odb = group('odb', node('orderdb'), ['orderdb'])
const card = group('card', node('charge'), ['charge'], 'business', 'uncategorized')
const limit = group('limit', node('checkout'), ['checkout'], 'client', 'uncategorized')
const invA = group('invA', node('invdb'), ['invdb', 'reserve', 'create', 'checkout'])
const invB = group('invB', node('invdb'), ['invdb', 'list', 'products'])

function collection(
  counts: Record<string, number>,
  metrics: Record<string, number>,
  extra: Partial<CollectionResult> = {}
): CollectionResult {
  return {
    collectedAt: '2026-11-27T06:15:08Z',
    isBackfill: false,
    bucketMinutes: 5,
    from: START,
    to: '2026-11-27T06:15:00Z',
    nodeMetrics: Object.entries(metrics).map(([id, requests]) => metric(id, START, requests, 0)),
    errorCounts: Object.entries(counts).map(([errorGroupId, count]) => ({
      errorGroupId,
      start: START,
      count
    })),
    gaps: [],
    ...extra
  }
}

describe('R7.1 數字卡片', () => {
  it('R7.1 系統錯誤 399、信用卡被拒 6、限流 4 → 系統錯誤 399、業務錯誤 6（限流兩者都不計）', () => {
    const cards = overviewCards(
      [pay, card, limit],
      new Map([
        ['pay', 399],
        ['card', 6],
        ['limit', 4]
      ]),
      new Map(),
      ENTRIES
    )
    expect(cards.systemErrors).toBe(399)
    expect(cards.businessErrors).toBe(6)
  })

  it('R7.1 inventory_db 有兩個錯誤類型 →「錯誤來源」只算 1 個', () => {
    expect(
      overviewCards(
        [invA, invB],
        new Map([
          ['invA', 30],
          ['invB', 20]
        ]),
        new Map(),
        ENTRIES
      ).sources
    ).toBe(1)
  })

  it('R7.1 入口 errors 20、requests 100，錯誤類型次數相加 25 → 影響的請求比例 20%', () => {
    const nodeTotals = new Map([
      ['checkout', totals(60, 15)],
      ['products', totals(40, 5)]
    ])
    const cards = overviewCards(
      [invA, invB],
      new Map([
        ['invA', 15],
        ['invB', 10]
      ]),
      nodeTotals,
      ENTRIES
    )
    expect(cards.impactRatio).toBeCloseTo(0.2)
  })
})

describe('R7.2 圖表', () => {
  const dataset = (entryErrors: number, entryRequests: number): MetricsDataset => ({
    bucketMinutes: 5,
    from: HOUR.from,
    to: HOUR.to,
    nodeMetrics: [metric('checkout', START, entryRequests, entryErrors)],
    errorCounts: [
      { errorGroupId: 'pay', start: START, count: 300 },
      { errorGroupId: 'card', start: START, count: 20 }
    ],
    gaps: []
  })

  it('R7.2 某個小時系統錯誤 300、業務錯誤 20 → 長條堆疊 300 與 20', () => {
    const bar = chartBar(HOUR, dataset(0, 100), [pay, card], ENTRIES)
    expect([bar.systemErrors, bar.businessErrors]).toEqual([300, 20])
  })

  it('R7.2 影響的請求比例 5% → 以錯誤色標示；4.9% → 不標示', () => {
    expect(chartBar(HOUR, dataset(50, 1000), [pay], ENTRIES).isAnomaly).toBe(true)
    expect(chartBar(HOUR, dataset(49, 1000), [pay], ENTRIES).isAnomaly).toBe(false)
  })
})

describe('R7.3 收集通知的摘要', () => {
  it('R7.3 payments_db（錯誤）與 order_db（警告）→ errorCount 相加、sourceCount 2、severity error', () => {
    const n = buildNotification(
      'n1',
      collection({ pay: 84, odb: 1 }, { paydb: 284, orderdb: 270 }),
      [pay, odb],
      SERVICES
    )
    expect([n.errorCount, n.sourceCount, n.severity]).toEqual([85, 2, 'error'])
  })

  it('R7.3 沒有系統錯誤、只有業務錯誤 → errorCount 0、severity none', () => {
    const n = buildNotification('n2', collection({ card: 3 }, { charge: 284 }), [card], SERVICES)
    expect([n.errorCount, n.sourceCount, n.severity]).toEqual([0, 0, 'none'])
  })

  it('R7.3 gap 的 service 為 null → gapServices 為全部 5 個服務', () => {
    const gaps = [
      {
        from: START,
        to: '2026-11-27T06:13:00Z',
        service: null,
        reason: 'collector_offline' as const
      }
    ]
    expect(buildNotification('n3', collection({}, {}, { gaps }), [], SERVICES).gapServices).toEqual(
      SERVICES
    )
  })

  it('R7.3 收集結果為補收 → isBackfill 為是', () => {
    expect(
      buildNotification('n4', collection({}, {}, { isBackfill: true }), [], SERVICES).isBackfill
    ).toBe(true)
  })
})
