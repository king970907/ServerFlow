import { describe, expect, it } from 'vitest'
import type { RequestListItem, ServiceNode } from '@/types'
import { buildRequestsCsv, requestsCsvFileName } from '@/utils/exportRequestsCsv'
import { group, node } from './fixtures'

const n = (id: string): ServiceNode => ({ id, service: 's', parents: [], label: id, kind: 'api' })
const W = {
  from: new Date(2026, 10, 27, 14, 0).toISOString(),
  to: new Date(2026, 10, 27, 15, 0).toISOString()
}
const item: RequestListItem = {
  requestId: 'a1',
  errorGroupId: 'pay',
  occurredAt: new Date(2026, 10, 27, 14, 13, 5, 412).toISOString(),
  durationMs: 110,
  entryStatusCode: 502,
  originDurationMs: 20,
  statusCode: 503,
  errorCode: 'DB_POOL_EXHAUSTED',
  message: 'pool exhausted, 10/10 busy'
}

describe('請求明細 CSV（BDD Feature 4）', () => {
  it('檔名', () => {
    expect(requestsCsvFileName(W)).toBe('server-flow_requests_2026-11-27_1400-1500.csv')
  })

  it('每一列是一筆請求：時間到毫秒、使用者收到的狀態碼、錯誤來源與它的耗時、原始訊息（含逗號時加引號）', () => {
    const pay = group('pay', node('paydb'), ['paydb', 'charge'])
    const [header, row] = buildRequestsCsv([item], pay, [n('paydb'), n('charge')])
      .slice(1)
      .split('\r\n')
    expect(header.split(',')).toHaveLength(9)
    expect(row).toBe(
      '2026-11-27 14:13:05.412,a1,110,502,paydb,20,503,DB_POOL_EXHAUSTED,"pool exhausted, 10/10 busy"'
    )
  })
})
