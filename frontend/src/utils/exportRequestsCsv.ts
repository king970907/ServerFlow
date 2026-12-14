import type { ErrorGroup, RequestListItem, ServiceNode, TimeWindow } from '@/types'
import { csvFileName, toCsv } from './exportCsv'

const HEADER = [
  '發生時間',
  'request_id',
  '耗時（ms）',
  '使用者收到的狀態碼',
  '錯誤來源',
  '錯誤來源耗時（ms）',
  '錯誤來源狀態碼',
  '錯誤代碼',
  '原始訊息'
]

/** 檔名：server-flow_requests_2026-11-27_1400-1500.csv */
export function requestsCsvFileName(window: TimeWindow): string {
  return csvFileName(window).replace('server-flow_', 'server-flow_requests_')
}

/** 發生時間到毫秒（本地時間）：2026-11-27 14:13:05.412 */
function timestamp(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

/** 請求明細（BDD Feature 4「匯出請求明細」）：每一列是一筆請求，依時間排序 */
export function buildRequestsCsv(
  items: RequestListItem[],
  group: ErrorGroup,
  nodes: ServiceNode[]
): string {
  const label = (id: string) => nodes.find((n) => n.id === id)?.label ?? id
  const loc = group.location
  const origin =
    loc.type === 'node' ? label(loc.nodeId) : `${label(loc.callerId)} → ${label(loc.calleeId)}`
  return toCsv([
    HEADER,
    ...items.map((r) => [
      timestamp(r.occurredAt),
      r.requestId,
      r.durationMs,
      r.entryStatusCode,
      origin,
      r.originDurationMs,
      r.statusCode ?? '',
      r.errorCode,
      r.message
    ])
  ])
}
