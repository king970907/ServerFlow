import type { ErrorCategory, ErrorGroup, ServiceNode, TimeWindow } from '@/types'
import { ERROR_CATEGORY_LABEL, ERROR_KIND_META } from '@/types'
import type { ErrorCountBucket } from '@/types'
import { inWindow } from './aggregate'
import { formatClock } from './format'
import { impactedRequests } from './propagation'

const HEADER = [
  '時段',
  '位置',
  '位置類型',
  '服務',
  '節點',
  '呼叫端',
  '被呼叫端',
  '錯誤訊息',
  '錯誤分類',
  '錯誤種類',
  '次數',
  '影響的請求數',
  '首次出現',
  '最後出現',
  '是否為錯誤來源',
  '傳播路徑'
]

const pad = (n: number) => String(n).padStart(2, '0')
const localDate = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 檔名：server-flow_2026-11-27_1400-1500.csv */
export function csvFileName(window: TimeWindow): string {
  const hhmm = (iso: string) => formatClock(iso).replace(':', '')
  const fromDay = localDate(window.from)
  // 結束時間不含，用前一毫秒判斷是不是同一天（例如 14:00–00:00 仍算同一天）
  const toDay = localDate(new Date(Date.parse(window.to) - 1).toISOString())
  const to = fromDay === toDay ? hhmm(window.to) : `${localDate(window.to)}_${hhmm(window.to)}`
  return `server-flow_${fromDay}_${hhmm(window.from)}-${to}.csv`
}

const escape = (value: string | number) => {
  const text = String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * 報表（BDD Feature 8）：每一列是「一個位置上的一種錯誤類型」。
 * 錯誤來源的位置一列（是否為錯誤來源：是），受影響的每個節點各一列（否）。
 * categories 為目前的分類篩選；null 代表全部。開頭加 BOM，Excel 打開中文不會亂碼。
 */
export function buildCsv(
  window: TimeWindow,
  groups: readonly ErrorGroup[],
  errorCounts: ErrorCountBucket[],
  nodes: ServiceNode[],
  entries: Set<string>,
  categories: Set<ErrorCategory> | null
): string {
  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  const name = (id: string) => `${nodeById.get(id)?.service} / ${nodeById.get(id)?.label}`
  // 時段跨日時，開始與結束都寫日期；首次／最後出現也加上日期，避免「首次 21:40、最後 21:35」看起來順序相反
  const crossDay =
    localDate(window.from) !== localDate(new Date(Date.parse(window.to) - 1).toISOString())
  const period = crossDay
    ? `${localDate(window.from)} ${formatClock(window.from)}–${localDate(window.to)} ${formatClock(window.to)}`
    : `${localDate(window.from)} ${formatClock(window.from)}–${formatClock(window.to)}`
  const when = (iso: string) =>
    crossDay ? `${localDate(iso)} ${formatClock(iso)}` : formatClock(iso)
  const rows: Array<Array<string | number>> = [HEADER]

  for (const group of groups) {
    if (categories && !categories.has(group.category)) continue
    const buckets = errorCounts
      .filter((b) => b.errorGroupId === group.id && inWindow(b.start, window))
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    const count = buckets.reduce((t, b) => t + b.count, 0)
    if (count === 0) continue

    const isSystem = ERROR_KIND_META[group.kind].isError
    const common = [
      group.message,
      ERROR_CATEGORY_LABEL[group.category],
      group.kind,
      count,
      // 用戶端錯誤、業務錯誤不算錯誤：影響的請求數與是否為錯誤來源填「—」（BDD Feature 8）
      isSystem ? impactedRequests(group, count, entries) : '—',
      when(buckets[0].start),
      when(buckets.at(-1)!.start)
    ]
    const path = group.propagationPath.map((s) => nodeById.get(s.nodeId)?.label).join(' → ')
    const loc = group.location

    if (loc.type === 'node') {
      const node = nodeById.get(loc.nodeId)
      rows.push([
        period,
        name(loc.nodeId),
        '節點',
        node?.service ?? '',
        node?.label ?? '',
        '',
        '',
        ...common,
        isSystem ? '是' : '—',
        path
      ])
    } else {
      rows.push([
        period,
        `${name(loc.callerId)} → ${name(loc.calleeId)}`,
        '連線',
        nodeById.get(loc.callerId)?.service ?? '',
        '',
        name(loc.callerId),
        name(loc.calleeId),
        ...common,
        isSystem ? '是' : '—',
        path
      ])
    }

    const affected = group.propagationPath.map((s) => s.nodeId).slice(loc.type === 'node' ? 1 : 0)
    for (const id of affected) {
      const node = nodeById.get(id)
      rows.push([
        period,
        name(id),
        '節點',
        node?.service ?? '',
        node?.label ?? '',
        '',
        '',
        ...common,
        '否',
        path
      ])
    }
  }

  return toCsv(rows)
}

const BOM = String.fromCharCode(0xfeff)

/** 組成 CSV；開頭加 BOM，Excel 打開中文不會亂碼 */
export function toCsv(rows: Array<Array<string | number>>): string {
  return BOM + rows.map((row) => row.map(escape).join(',')).join('\r\n')
}
