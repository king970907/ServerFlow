import { describe, expect, it } from 'vitest'
import type { ServiceNode } from '@/types'
import { buildCsv, csvFileName } from '@/utils/exportCsv'
import { ENTRIES, call, group, node } from './fixtures'

const n = (id: string, service: string): ServiceNode => ({
  id,
  service,
  parents: [],
  label: id,
  kind: 'api'
})
const NODES = [
  n('checkout', 'gateway'),
  n('create', 'order'),
  n('charge', 'payment'),
  n('paydb', 'payment')
]
const W = {
  from: new Date(2026, 10, 27, 14, 0).toISOString(),
  to: new Date(2026, 10, 27, 15, 0).toISOString()
}
const at = (m: number) => new Date(2026, 10, 27, 14, m).toISOString()

const pay = group('pay', node('paydb'), ['paydb', 'charge', 'create', 'checkout'])
const timeout = group(
  'call',
  call('create', 'charge'),
  ['create', 'checkout'],
  'network',
  'timeout'
)
const counts = [
  { errorGroupId: 'pay', start: at(0), count: 300 },
  { errorGroupId: 'pay', start: at(55), count: 77 },
  { errorGroupId: 'call', start: at(10), count: 60 }
]
const lines = (csv: string) =>
  csv
    .replace('﻿', '')
    .split('\r\n')
    .map((l) => l.split(','))

describe('CSV 匯出（BDD Feature 8）', () => {
  it('檔名包含日期與時段', () => {
    expect(csvFileName(W)).toBe('server-flow_2026-11-27_1400-1500.csv')
  })

  it('時段跨日時，檔名寫出兩個日期', () => {
    const day = {
      from: new Date(2026, 10, 27, 20, 55).toISOString(),
      to: new Date(2026, 10, 28, 20, 55).toISOString()
    }
    expect(csvFileName(day)).toBe('server-flow_2026-11-27_2055-2026-11-28_2055.csv')
  })

  it('開頭有 BOM，Excel 打開中文不會亂碼', () => {
    expect(buildCsv(W, [pay], counts, NODES, ENTRIES, null).startsWith('﻿')).toBe(true)
  })

  it('節點與連線的位置欄位；受影響節點各一列，是否為錯誤來源為否', () => {
    const rows = lines(buildCsv(W, [pay, timeout], counts, NODES, ENTRIES, null))
    const payRow = rows.find((r) => r[1] === 'payment / paydb')!
    expect([
      payRow[4],
      payRow[5],
      payRow[6],
      payRow[10],
      payRow[12],
      payRow[13],
      payRow[14]
    ]).toEqual(['paydb', '', '', '377', '14:00', '14:55', '是'])
    const callRow = rows.find((r) => r[2] === '連線')!
    expect([callRow[4], callRow[5], callRow[6]]).toEqual(['', 'order / create', 'payment / charge'])
    expect(rows.filter((r) => r[7] === 'pay' && r[14] === '否').map((r) => r[4])).toEqual([
      'charge',
      'create',
      'checkout'
    ])
  })

  it('時段跨日時，時段與首次／最後出現都寫日期', () => {
    const day = {
      from: new Date(2026, 10, 27, 21, 40).toISOString(),
      to: new Date(2026, 10, 28, 21, 40).toISOString()
    }
    const late = [
      { errorGroupId: 'pay', start: new Date(2026, 10, 27, 21, 40).toISOString(), count: 1 },
      { errorGroupId: 'pay', start: new Date(2026, 10, 28, 21, 35).toISOString(), count: 1 }
    ]
    const row = lines(buildCsv(day, [pay], late, NODES, ENTRIES, null))[1]
    expect(row[0]).toBe('2026-11-27 21:40–2026-11-28 21:40')
    expect([row[12], row[13]]).toEqual(['2026-11-27 21:40', '2026-11-28 21:35'])
  })

  it('用戶端錯誤與業務錯誤：影響的請求數與是否為錯誤來源填「—」', () => {
    const limit = group('limit', node('checkout'), ['checkout'], 'client', 'uncategorized')
    const rows = lines(
      buildCsv(
        W,
        [limit],
        [{ errorGroupId: 'limit', start: at(5), count: 38 }],
        NODES,
        ENTRIES,
        null
      )
    )
    expect([rows[1][11], rows[1][14]]).toEqual(['—', '—'])
  })

  it('套用目前的分類篩選', () => {
    const rows = lines(buildCsv(W, [pay, timeout], counts, NODES, ENTRIES, new Set(['database'])))
    expect(rows.slice(1).every((r) => r[8] === '資料庫')).toBe(true)
  })
})
