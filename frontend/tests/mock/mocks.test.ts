/**
 * 假資料的測試：假資料模式是備援展示，和 src/mocks 一起保留。
 * 標 R 編號的是後端規則的核心測試（暫以假資料驗證，之後改由後端 pytest 驗證）；
 * 沒有編號的是輔助測試，可以刪除。
 */
import { describe, expect, it } from 'vitest'
import {
  ERROR,
  MOCK_ERROR_GROUPS,
  MOCK_TOPOLOGY,
  NODE,
  buildRequestTrace,
  buildRequestTraceById,
  buildSampleLogs,
  listRequests,
  buildTraceSummary,
  createCollectionResults,
  generateMetrics
} from '@/mocks'
import { ERROR_KIND_META, type ErrorCategory, type ErrorGroup } from '@/types'

/** 台灣時間（UTC+8）的日期；劇本一律寫台灣時間 */
const tw = (day: number, hour: number, minute = 0) =>
  new Date(Date.UTC(2026, 10, day, hour - 8, minute))
const iso = (date: Date) => date.toISOString()

/** 現在 = 台灣時間 11/27 15:00；最近 24 小時 = 11/26 15:00 ～ 11/27 15:00 */
const NOW = tw(27, 15)
const dataset = generateMetrics(NOW)
const groupById = new Map(MOCK_ERROR_GROUPS.map((g) => [g.id, g]))

const countAt = (errorGroupId: string, start: Date) =>
  dataset.errorCounts.find((b) => b.errorGroupId === errorGroupId && b.start === iso(start))
    ?.count ?? 0
const metricAt = (nodeId: string, start: Date) =>
  dataset.nodeMetrics.find((m) => m.nodeId === nodeId && m.start === iso(start))
const sumBetween = (errorGroupId: string, from: Date, to: Date) =>
  dataset.errorCounts
    .filter((b) => b.errorGroupId === errorGroupId && b.start >= iso(from) && b.start < iso(to))
    .reduce((sum, b) => sum + b.count, 0)
const isError = (g: ErrorGroup) => ERROR_KIND_META[g.kind].isError

describe('generateMetrics：基本性質（輔助）', () => {
  it('同樣的時間產生同樣的資料', () => {
    expect(generateMetrics(NOW)).toEqual(dataset)
  })

  it('涵蓋最近 24 小時，時間桶對齊 5 分鐘', () => {
    expect(dataset.from).toBe(iso(tw(26, 15)))
    expect(dataset.to).toBe(iso(tw(27, 15)))
    expect(dataset.nodeMetrics.every((m) => new Date(m.start).getUTCMinutes() % 5 === 0)).toBe(true)
  })

  it('R3.7 每個節點的 errors 不超過 requests', () => {
    expect(dataset.nodeMetrics.every((m) => m.errors <= m.requests)).toBe(true)
  })

  it('錯誤次數一定大於 0（只記錄 count > 0）', () => {
    expect(dataset.errorCounts.every((b) => b.count > 0)).toBe(true)
  })
})

describe('假資料的邊界狀況（docs/mock/mock-scenario.md）', () => {
  it('M1 R3.3 錯誤一路往上傳到入口：14:00 開始，入口的 errors 包含它', () => {
    expect(countAt(ERROR.paymentsDbTimeout, tw(27, 13, 55))).toBe(0)
    const count = countAt(ERROR.paymentsDbTimeout, tw(27, 14, 0))
    expect(count).toBeGreaterThan(50)
    expect(metricAt(NODE.checkout, tw(27, 14, 0))!.errors).toBeGreaterThanOrEqual(count)
    const total = sumBetween(ERROR.paymentsDbTimeout, tw(27, 14), tw(27, 15))
    expect(total).toBeGreaterThan(330)
    expect(total).toBeLessThan(430)
  })

  it('M2 R3.2 呼叫失敗：錯誤在連線上，被呼叫端 charge 的 errors 不包含它', () => {
    const group = groupById.get(ERROR.chargeCallTimeout)!
    expect(group.location).toEqual({
      type: 'call',
      callerId: NODE.createOrder,
      calleeId: NODE.charge
    })
    expect(group.propagationPath[0].nodeId).toBe(NODE.createOrder)
    const start = tw(27, 14, 15)
    expect(countAt(ERROR.chargeCallTimeout, start)).toBeGreaterThan(0)
    expect(metricAt(NODE.charge, start)!.errors).toBe(countAt(ERROR.paymentsDbTimeout, start))
  })

  it('M3 R3.5 同一個錯誤來源往兩個方向傳播：位置與訊息相同、入口不同', () => {
    const a = groupById.get(ERROR.inventoryDbTimeoutViaReserve)!
    const b = groupById.get(ERROR.inventoryDbTimeoutViaList)!
    expect(a.location).toEqual(b.location)
    expect(a.message).toBe(b.message)
    expect(a.propagationPath.at(-1)!.nodeId).toBe(NODE.checkout)
    expect(b.propagationPath.at(-1)!.nodeId).toBe(NODE.products)
    expect(countAt(a.id, tw(27, 10, 5))).toBeGreaterThan(0)
    expect(countAt(b.id, tw(27, 10, 5))).toBeGreaterThan(0)
  })

  it('偶發錯誤的錯誤率低於 5%', () => {
    const metrics = dataset.nodeMetrics.filter((m) => m.nodeId === NODE.orderDb)
    const rate =
      metrics.reduce((s, m) => s + m.errors, 0) / metrics.reduce((s, m) => s + m.requests, 0)
    expect(rate).toBeGreaterThan(0)
    expect(rate).toBeLessThan(0.05)
  })

  it('數字超過 999：20:00–21:00 金流 API 的錯誤', () => {
    expect(sumBetween(ERROR.providerUnavailable, tw(26, 20), tw(26, 21))).toBeGreaterThan(999)
  })

  it('M7 R3.1 業務錯誤不計入節點的 errors', () => {
    expect(groupById.get(ERROR.cardDeclined)!.kind).toBe('business')
    const start = tw(27, 13, 0)
    expect(countAt(ERROR.cardDeclined, start)).toBeGreaterThan(0)
    expect(metricAt(NODE.charge, start)!.errors).toBe(0)
  })

  it('M8 R1 限流 429 與請求格式錯誤 422 都是 client', () => {
    expect(groupById.get(ERROR.rateLimited)!.kind).toBe('client')
    expect(groupById.get(ERROR.validation)!.kind).toBe('client')
  })

  it('未分類的錯誤仍是系統錯誤', () => {
    const group = groupById.get(ERROR.unexpectedEof)!
    expect(group.category).toBe('uncategorized')
    expect(group.kind).toBe('system')
    expect(sumBetween(group.id, tw(26, 16), tw(26, 17))).toBeGreaterThan(0)
  })

  it('只有變慢、沒有錯誤：p95 升高但沒有系統錯誤', () => {
    const start = tw(26, 17, 10)
    expect(metricAt(NODE.inventoryDb, start)!.p95Ms).toBeGreaterThanOrEqual(1000)
    expect(metricAt(NODE.inventoryDb, start)!.errors).toBe(0)
  })

  it('沒有流量：請求數為 0，p95 為 null', () => {
    const metric = metricAt(NODE.listProducts, tw(27, 3))
    expect(metric).toEqual(expect.objectContaining({ requests: 0, errors: 0, p95Ms: null }))
  })

  it('有完全沒有系統錯誤的時間桶', () => {
    const start = iso(tw(27, 3))
    const systemErrors = dataset.errorCounts.filter(
      (b) => b.start === start && isError(groupById.get(b.errorGroupId)!)
    )
    expect(systemErrors).toHaveLength(0)
  })

  it('M13 收集程式斷線：18:00–18:03 記為 gap，18:00 的時間桶只有部分資料', () => {
    expect(dataset.gaps).toContainEqual({
      from: iso(tw(26, 18)),
      to: iso(tw(26, 18, 3)),
      service: null,
      reason: 'collector_offline'
    })
    const partial = metricAt(NODE.checkout, tw(26, 18, 0))!.requests
    const full = metricAt(NODE.checkout, tw(26, 18, 5))!.requests
    expect(partial).toBeLessThan(full * 0.6)
  })

  it('M13 收集程式斷線：18:05 沒有推送，18:10 推送一般結果與補收結果', () => {
    expect(createCollectionResults(tw(26, 18, 5))).toEqual([])
    const results = createCollectionResults(tw(26, 18, 10))
    expect(results.map((r) => [r.from, r.isBackfill])).toEqual([
      [iso(tw(26, 18, 5)), false],
      [iso(tw(26, 18, 0)), true]
    ])
    expect(results[1].gaps).toHaveLength(1)
  })

  it('M13 斷線期間打開儀表板：18:00 的時間桶尚未補收，整段算沒有資料', () => {
    const during = generateMetrics(tw(26, 18, 7))
    expect(during.nodeMetrics.some((m) => m.start === iso(tw(26, 18, 0)))).toBe(false)
    expect(during.gaps[0]).toEqual(
      expect.objectContaining({ from: iso(tw(26, 18)), to: iso(tw(26, 18, 5)) })
    )
  })

  it('M14 只有 inventory 斷線：該服務的節點沒有資料，其他服務照常', () => {
    const start = tw(26, 21, 5)
    expect(metricAt(NODE.inventoryDb, start)).toBeUndefined()
    expect(metricAt(NODE.checkout, start)).toBeDefined()
    expect(dataset.gaps).toContainEqual(
      expect.objectContaining({ service: 'inventory', reason: 'source_offline' })
    )
  })

  it('M15 R8 請求追蹤有兩種失敗方式：最快約 0.2 秒、中位數約 3 秒', () => {
    const summary = buildTraceSummary(dataset, ERROR.paymentsDbTimeout, tw(27, 14), tw(27, 15))!
    expect(summary.minMs).toBeLessThan(300)
    expect(summary.medianMs).toBeGreaterThan(2500)
    const fastest = buildRequestTrace(
      dataset,
      ERROR.paymentsDbTimeout,
      'fastest',
      tw(27, 14),
      tw(27, 15)
    )!
    const origin = fastest.spans.find((s) => s.isOrigin)!
    expect(origin.errorCode).toBe('DB_POOL_EXHAUSTED')
    expect(origin.statusCode).toBe(503)
  })

  it('M16 R8 選取時段內只有 1 筆請求', () => {
    const summary = buildTraceSummary(dataset, ERROR.createValueError, tw(27, 7), tw(27, 8))!
    expect(summary.count).toBe(1)
    expect(summary.minMs).toBe(summary.maxMs)
  })

  it('時間範圍跨過午夜', () => {
    const dates = new Set(
      dataset.nodeMetrics.map((m) =>
        new Date(new Date(m.start).getTime() + 8 * 3600_000).getUTCDate()
      )
    )
    expect(dates.size).toBe(2)
  })
})

describe('R4 錯誤分類', () => {
  function classify(group: ErrorGroup): ErrorCategory {
    const nodeId = group.location.type === 'node' ? group.location.nodeId : group.location.calleeId
    const kind = MOCK_TOPOLOGY.nodes.find((n) => n.id === nodeId)?.kind
    if (kind === 'database') return 'database'
    if (kind === 'cache') return 'cache'
    if (kind === 'external') return 'thirdParty'
    if (group.statusCode === 504 || group.errorCode === 'CALL_TIMEOUT') return 'timeout'
    if (group.statusCode === 500) return 'codeError'
    return 'uncategorized'
  }

  it.each(MOCK_ERROR_GROUPS.map((g) => [g.errorCode, g] as const))(
    '%s 的分類符合規則',
    (_code, group) => {
      expect(group.category).toBe(classify(group))
    }
  )

  it('R1 429 一律為 client', () => {
    MOCK_ERROR_GROUPS.filter((g) => g.statusCode === 429).forEach((g) =>
      expect(g.kind).toBe('client')
    )
  })
})

describe('R8 請求追蹤', () => {
  const range = [tw(27, 14), tw(27, 15)] as const

  it('R8 最慢清單由長到短、最快清單由短到長，各最多 10 筆', () => {
    const slowest = listRequests(dataset, ERROR.paymentsDbTimeout, 'slowest', ...range, 10)
    const fastest = listRequests(dataset, ERROR.paymentsDbTimeout, 'fastest', ...range, 10)
    expect(slowest).toHaveLength(10)
    expect(fastest).toHaveLength(10)
    slowest
      .slice(1)
      .forEach((r, i) => expect(r.durationMs).toBeLessThanOrEqual(slowest[i].durationMs))
    fastest
      .slice(1)
      .forEach((r, i) => expect(r.durationMs).toBeGreaterThanOrEqual(fastest[i].durationMs))
  })

  it('R8 不足 10 筆時全部列出', () => {
    expect(
      listRequests(dataset, ERROR.createValueError, 'slowest', tw(27, 7), tw(27, 8), 10)
    ).toHaveLength(1)
  })

  it('R8 兩種失敗方式時，最快清單的第一筆是 503 · 拒絕', () => {
    const [first] = listRequests(dataset, ERROR.paymentsDbTimeout, 'fastest', ...range, 10)
    expect([first.statusCode, first.errorCode]).toEqual([503, 'DB_POOL_EXHAUSTED'])
  })

  it('R8 匯出明細包含範圍內全部請求，依時間由早到晚', () => {
    const all = listRequests(dataset, ERROR.paymentsDbTimeout, 'time', ...range)
    const summary = buildTraceSummary(dataset, ERROR.paymentsDbTimeout, ...range)!
    expect(all).toHaveLength(summary.count)
    all
      .slice(1)
      .forEach((r, i) =>
        expect(Date.parse(r.occurredAt)).toBeGreaterThanOrEqual(Date.parse(all[i].occurredAt))
      )
  })

  it('請求明細：使用者收到入口的狀態碼，錯誤來源耗時不超過總耗時', () => {
    for (const r of listRequests(dataset, ERROR.paymentsDbTimeout, 'time', ...range)) {
      expect(r.entryStatusCode).toBe(502)
      expect(r.originDurationMs).toBeLessThanOrEqual(r.durationMs)
    }
  })

  it('R8 以 request_id 取得的瀑布圖就是那一筆', () => {
    const [item] = listRequests(dataset, ERROR.paymentsDbTimeout, 'slowest', ...range, 1)
    const trace = buildRequestTraceById(dataset, ERROR.paymentsDbTimeout, item.requestId, ...range)!
    expect([trace.requestId, trace.totalMs, trace.pick]).toEqual([
      item.requestId,
      item.durationMs,
      null
    ])
  })

  it('最慢 ≥ 代表性 ≥ 最快', () => {
    const args = [dataset, ERROR.paymentsDbTimeout] as const
    const range = [tw(27, 14), tw(27, 15)] as const
    const slowest = buildRequestTrace(...args, 'slowest', ...range)!
    const representative = buildRequestTrace(...args, 'representative', ...range)!
    const fastest = buildRequestTrace(...args, 'fastest', ...range)!
    expect(slowest.totalMs).toBeGreaterThanOrEqual(representative.totalMs)
    expect(representative.totalMs).toBeGreaterThanOrEqual(fastest.totalMs)
  })

  it('R3.6 依序呼叫：redis 斷線時請求不會走到 create_order', () => {
    const trace = buildRequestTrace(
      dataset,
      ERROR.redisReset,
      'representative',
      tw(26, 22),
      tw(26, 23)
    )!
    expect(trace.spans.some((s) => s.nodeId === NODE.createOrder)).toBe(false)
    expect(trace.spans.find((s) => s.isOrigin)!.nodeId).toBe(NODE.redis)
  })

  it('R3.2 呼叫失敗：被呼叫端沒有 span，呼叫端是錯誤來源', () => {
    const trace = buildRequestTrace(
      dataset,
      ERROR.chargeCallTimeout,
      'representative',
      tw(27, 14),
      tw(27, 15)
    )!
    expect(trace.spans.some((s) => s.nodeId === NODE.charge)).toBe(false)
    const origin = trace.spans.find((s) => s.isOrigin)!
    expect(origin.nodeId).toBe(NODE.createOrder)
    expect(origin.errorCode).toBe('CALL_TIMEOUT')
  })

  it('往 GET /products 傳播的錯誤，trace 從 GET /products 開始', () => {
    const trace = buildRequestTrace(
      dataset,
      ERROR.inventoryDbTimeoutViaList,
      'representative',
      tw(27, 10),
      tw(27, 11)
    )!
    expect(trace.spans[0].nodeId).toBe(NODE.products)
  })

  it('入口 span 涵蓋所有子 span', () => {
    const trace = buildRequestTrace(
      dataset,
      ERROR.paymentsDbTimeout,
      'representative',
      tw(27, 14),
      tw(27, 15)
    )!
    const root = trace.spans[0]
    expect(
      trace.spans.every((s) => s.startMs + s.durationMs <= root.startMs + root.durationMs)
    ).toBe(true)
  })
})

describe('buildSampleLogs（輔助）', () => {
  it('最多 5 筆、由新到舊，訊息不含正規化的佔位符', () => {
    const logs = buildSampleLogs(dataset, ERROR.paymentsDbTimeout, tw(27, 14), tw(27, 15))
    expect(logs).toHaveLength(5)
    expect([...logs].sort((a, b) => b.timestamp.localeCompare(a.timestamp))).toEqual(logs)
    expect(logs.every((l) => !l.message.includes('<'))).toBe(true)
  })
})
