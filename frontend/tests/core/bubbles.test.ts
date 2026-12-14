import { describe, expect, it } from 'vitest'
import type { CollectionResult } from '@/types'
import { buildBubbles, formatCount, latestIncrements, severityOf } from '@/utils/bubbles'
import { ENTRIES, call, group, node, totals } from './fixtures'

const PAY_PATH = ['paydb', 'charge', 'create', 'checkout']
const requests = (entries: Record<string, number>) =>
  new Map(Object.entries(entries).map(([k, v]) => [k, totals(v)]))
const counts = (entries: Record<string, number>) => new Map(Object.entries(entries))

const invA = group('invA', node('invdb'), ['invdb', 'reserve', 'create', 'checkout'])
const invB = group('invB', node('invdb'), ['invdb', 'list', 'products'])
const eof = group(
  'eof',
  node('charge'),
  ['charge', 'create', 'checkout'],
  'system',
  'uncategorized'
)
const card = group('card', node('charge'), ['charge'], 'business', 'uncategorized')
const stock = group('stock', node('reserve'), ['reserve'], 'business', 'uncategorized')
const callTimeout = group(
  'call',
  call('create', 'charge'),
  ['create', 'checkout'],
  'network',
  'timeout'
)
const payDb = group('pay', node('paydb'), PAY_PATH)
const redis = group('redis', node('redis'), ['redis'], 'system', 'cache')

describe('R6.1 泡泡的位置與數字', () => {
  it('R6.1 inventory_db 往兩個方向傳播的兩個錯誤類型（30、20）合成一個泡泡，數字 50', () => {
    const bubbles = buildBubbles(
      [invA, invB],
      counts({ invA: 30, invB: 20 }),
      requests({ invdb: 9000 }),
      ENTRIES
    )
    expect(bubbles).toHaveLength(1)
    expect(bubbles[0].count).toBe(50)
  })

  it('R6.1 charge 有 EOF 12 次、信用卡被拒 52 次 → 數字 12（業務錯誤不計入）', () => {
    const [bubble] = buildBubbles(
      [eof, card],
      counts({ eof: 12, card: 52 }),
      requests({ charge: 3410 }),
      ENTRIES
    )
    expect(bubble.count).toBe(12)
  })

  it('R6.1 同上並打開「顯示業務錯誤」→ 數字仍為 12，彈窗也列出業務錯誤且排在後面', () => {
    const [bubble] = buildBubbles(
      [card, eof],
      counts({ eof: 12, card: 52 }),
      requests({ charge: 3410 }),
      ENTRIES,
      {
        showBusiness: true,
        categories: null
      }
    )
    expect(bubble.count).toBe(12)
    expect(bubble.businessCount).toBe(52)
    expect(bubble.groups.map((g) => g.group.id)).toEqual(['eof', 'card'])
  })

  it('R6.1 reserve 只有庫存不足 21 次：打開「顯示業務錯誤」時數字 21，關閉時不顯示', () => {
    const args = [[stock], counts({ stock: 21 }), requests({ reserve: 3240 }), ENTRIES] as const
    expect(buildBubbles(...args)).toEqual([])
    const [bubble] = buildBubbles(...args, { showBusiness: true, categories: null })
    expect(bubble.count).toBe(21)
    expect(bubble.severity).toBe('business')
  })

  it('R6.1 篩選只勾「資料庫」：只計算資料庫類；沒有符合的錯誤時不顯示泡泡', () => {
    const filter = { showBusiness: false, categories: new Set(['database'] as const) }
    const bubbles = buildBubbles(
      [payDb, eof],
      counts({ pay: 377, eof: 12 }),
      requests({ paydb: 3410, charge: 3410 }),
      ENTRIES,
      filter
    )
    expect(bubbles.map((b) => [b.key, b.count])).toEqual([['paydb', 377]])
  })

  it('R6.1 create_order → charge 呼叫逾時 60 次：泡泡在連線上，節點的泡泡不包含它', () => {
    const bubbles = buildBubbles(
      [callTimeout, eof],
      counts({ call: 60, eof: 12 }),
      requests({ create: 3240, charge: 3410 }),
      ENTRIES
    )
    expect(bubbles.find((b) => b.key === 'create>charge')!.count).toBe(60)
    expect(bubbles.find((b) => b.key === 'charge')!.count).toBe(12)
    expect(bubbles.find((b) => b.key === 'create')).toBeUndefined()
  })

  it('R6.1 數字縮寫：999、1k、1.3k、12.5k', () => {
    expect([999, 1000, 1250, 12500].map(formatCount)).toEqual(['999', '1k', '1.3k', '12.5k'])
  })
})

describe('R6.2 嚴重度', () => {
  it('R6.2 錯誤 377、請求 3,410（11.1%）→ 錯誤', () => {
    expect(severityOf(377, 3410, 0, false)).toBe('error')
  })

  it('R6.2 錯誤率剛好 5% → 錯誤（等於門檻算錯誤）', () => {
    expect(severityOf(5, 100, 0, false)).toBe('error')
  })

  it('R6.2 錯誤率 4.9% → 警告', () => {
    expect(severityOf(49, 1000, 0, false)).toBe('warning')
  })

  it('R6.2 只有業務錯誤 → 業務', () => {
    expect(severityOf(0, 3410, 52, true)).toBe('business')
  })

  it('R6.2 沒有任何錯誤 → 不顯示泡泡', () => {
    expect(severityOf(0, 3410, 0, true)).toBeNull()
    expect(buildBubbles([payDb], counts({}), requests({ paydb: 3410 }), ENTRIES)).toEqual([])
  })

  it('R6.2 位置是呼叫時，分母用呼叫端 create_order 的請求數', () => {
    const [bubble] = buildBubbles(
      [callTimeout],
      counts({ call: 60 }),
      requests({ create: 1000, charge: 100 }),
      ENTRIES
    )
    expect(bubble.requests).toBe(1000)
    expect(bubble.severity).toBe('error')
  })
})

describe('R6.4 泡泡旁的「+N」', () => {
  const latest: CollectionResult = {
    collectedAt: '2026-11-27T06:15:08Z',
    isBackfill: false,
    bucketMinutes: 5,
    from: '2026-11-27T06:10:00Z',
    to: '2026-11-27T06:15:00Z',
    nodeMetrics: [],
    errorCounts: [
      { errorGroupId: 'pay', start: '2026-11-27T06:10:00Z', count: 40 },
      { errorGroupId: 'card', start: '2026-11-27T06:10:00Z', count: 3 }
    ],
    gaps: []
  }

  it('R6.4 選取時段包含最新一次收集，payments_db 這次有 40 次 → +40', () => {
    const increments = latestIncrements(
      latest,
      { from: '2026-11-27T06:00:00Z', to: '2026-11-27T07:00:00Z' },
      [payDb, card]
    )
    expect(increments.get('paydb')).toBe(40)
  })

  it('R6.4 選取時段不包含最新一次收集 → 不顯示', () => {
    expect(
      latestIncrements(latest, { from: '2026-11-27T01:00:00Z', to: '2026-11-27T02:00:00Z' }, [
        payDb
      ]).size
    ).toBe(0)
  })

  it('R6.4 這次收集 payments_db 為 0 次 → 不顯示（業務錯誤也不算）', () => {
    const increments = latestIncrements(
      latest,
      { from: '2026-11-27T06:00:00Z', to: '2026-11-27T07:00:00Z' },
      [redis, card]
    )
    expect(increments.size).toBe(0)
  })
})

describe('R6.5 影響的請求數', () => {
  it('R6.5 payments_db 的 DB 逾時 377 次傳到 POST /checkout → 377', () => {
    const [bubble] = buildBubbles([payDb], counts({ pay: 377 }), requests({ paydb: 3410 }), ENTRIES)
    expect(bubble.impacted).toBe(377)
  })

  it('R6.5 redis 的錯誤 100 次、路徑只有 redis → 0', () => {
    const [bubble] = buildBubbles(
      [redis],
      counts({ redis: 100 }),
      requests({ redis: 9000 }),
      ENTRIES
    )
    expect(bubble.impacted).toBe(0)
  })

  it('R6.5 inventory_db 30 次傳到 POST /checkout、20 次傳到 GET /products → 50', () => {
    const [bubble] = buildBubbles(
      [invA, invB],
      counts({ invA: 30, invB: 20 }),
      requests({ invdb: 9000 }),
      ENTRIES
    )
    expect(bubble.impacted).toBe(50)
  })

  it('R6.5 redis（次數 100、影響 0）排在 create_order → charge（次數 60、影響 60）後面', () => {
    const bubbles = buildBubbles(
      [redis, callTimeout],
      counts({ redis: 100, call: 60 }),
      requests({ redis: 9000, create: 3240 }),
      ENTRIES
    )
    expect(bubbles.map((b) => b.key)).toEqual(['create>charge', 'redis'])
  })

  it('R6.5 影響的請求數相同時，次數多的排在前面', () => {
    const a = group('a', node('redis'), ['redis'])
    const b = group('b', node('orderdb'), ['orderdb'])
    const bubbles = buildBubbles(
      [a, b],
      counts({ a: 3, b: 8 }),
      requests({ redis: 9000, orderdb: 9000 }),
      ENTRIES
    )
    expect(bubbles.map((x) => x.key)).toEqual(['orderdb', 'redis'])
  })
})
