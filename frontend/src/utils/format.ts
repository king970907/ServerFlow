import type { TimeWindow } from '@/types'

const pad = (n: number) => String(n).padStart(2, '0')

/** 本地時間的「時:分」 */
export function formatClock(iso: string): string {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 「月/日」 */
export function formatDay(iso: string): string {
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

/** 時段：14:00–15:00；跨日時加上日期 */
export function formatWindow(window: TimeWindow): string {
  const sameDay =
    formatDay(window.from) === formatDay(new Date(Date.parse(window.to) - 1).toISOString())
  if (sameDay) return `${formatClock(window.from)}–${formatClock(window.to)}`
  return `${formatDay(window.from)} ${formatClock(window.from)}–${formatDay(window.to)} ${formatClock(window.to)}`
}

/** 錯誤率：0.63%、11.1% */
export function formatPercent(rate: number): string {
  return `${(rate * 100).toFixed(rate > 0 && rate < 0.01 ? 2 : 1)}%`
}

/** 耗時：0.02s、3.12s */
export function formatSeconds(ms: number, digits = 2): string {
  return `${(ms / 1000).toFixed(digits)}s`
}

/** 時:分:秒 */
export function formatClockSeconds(iso: string): string {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 錯誤代碼對應的原因（畫面在狀態碼旁顯示） */
const REASON: Record<string, string> = {
  DB_TIMEOUT: '逾時',
  CALL_TIMEOUT: '逾時',
  DB_POOL_EXHAUSTED: '拒絕'
}

/** 結果：「504 · 逾時」「503 · 拒絕」「500」；沒有狀態碼時只顯示原因 */
export function formatResult(statusCode: number | null, errorCode: string | null): string {
  const reason = errorCode ? REASON[errorCode] : undefined
  if (statusCode === null) return reason ?? '沒有回應'
  return reason ? `${statusCode} · ${reason}` : String(statusCode)
}
