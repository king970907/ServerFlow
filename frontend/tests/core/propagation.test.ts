import { describe, expect, it } from 'vitest'
import { sumNodeMetrics } from '@/utils/aggregate'
import { affectedNodeIds, originNodeId } from '@/utils/propagation'
import { call, group, metric, node } from './fixtures'

describe('R6.3 受影響節點', () => {
  it('R6.3 選取 payments_db 的 DB 逾時 → 受影響為 charge、create_order、POST /checkout（不含 payments_db）', () => {
    const pay = group('pay', node('paydb'), ['paydb', 'charge', 'create', 'checkout'])
    expect(originNodeId(pay)).toBe('paydb')
    expect(affectedNodeIds(pay)).toEqual(['charge', 'create', 'checkout'])
  })

  it('R6.3 選取 create_order → charge 呼叫逾時 → 受影響為 create_order、POST /checkout；charge 不是；沒有來源節點', () => {
    const timeout = group(
      'call',
      call('create', 'charge'),
      ['create', 'checkout'],
      'network',
      'timeout'
    )
    expect(affectedNodeIds(timeout)).toEqual(['create', 'checkout'])
    expect(affectedNodeIds(timeout)).not.toContain('charge')
    expect(originNodeId(timeout)).toBeNull()
  })

  it('R6.3 選取 order_db 的 DB 逾時（路徑只有 order_db）→ 沒有受影響節點', () => {
    expect(affectedNodeIds(group('odb', node('orderdb'), ['orderdb']))).toEqual([])
  })

  it('R6.3 create_order 的 errors 加總 437、requests 3,410 → 失敗請求數 437、錯誤率 12.8%', () => {
    const total = sumNodeMetrics([metric('create', 'a', 3000, 400), metric('create', 'b', 410, 37)])
    expect(total.errors).toBe(437)
    expect(total.errorRate).toBeCloseTo(0.128, 3)
  })
})
