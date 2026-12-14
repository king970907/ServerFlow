import { BUCKET_MINUTES } from '@/constants/thresholds'
import type { TimeWindow } from '@/types'

/** 時間範圍（rules.md 5.1）：只有這兩個，都從「現在」往回算 */
export type TimeRangeKey = 'lastHour' | 'last24Hours'

export const TIME_RANGE_LABEL: Record<TimeRangeKey, string> = {
  lastHour: '最近 1 小時',
  last24Hours: '最近 24 小時'
}

const MINUTE_MS = 60_000
const BUCKET_MS = BUCKET_MINUTES * MINUTE_MS
const HOUR_MS = 60 * MINUTE_MS

const iso = (ms: number) => new Date(ms).toISOString()

/** 「現在」= 最新一個時間桶的結束時間：實際時間 15:27 → 15:25 */
export function currentNow(actual: Date): Date {
  return new Date(Math.floor(actual.getTime() / BUCKET_MS) * BUCKET_MS)
}

/** 時間範圍涵蓋的整段時間 */
export function rangeWindow(range: TimeRangeKey, now: Date): TimeWindow {
  const span = range === 'lastHour' ? HOUR_MS : 24 * HOUR_MS
  return { from: iso(now.getTime() - span), to: iso(now.getTime()) }
}

/** 下一個本地時間的整點（剛好是整點時回傳下一個小時） */
function nextLocalHour(ms: number): number {
  const date = new Date(ms)
  date.setMinutes(0, 0, 0)
  return date.getTime() + HOUR_MS
}

/**
 * 時間範圍的長條（rules.md 5.1）。
 * - 最近 1 小時：每 5 分鐘一根，共 12 根
 * - 最近 24 小時：依本地時間的整點切，頭尾可能不滿 1 小時，共 24～25 根
 * 點擊長條時，選取時段就是長條本身（實際涵蓋的時間）。
 */
export function buildBars(range: TimeRangeKey, now: Date): TimeWindow[] {
  const { from, to } = rangeWindow(range, now)
  const start = Date.parse(from)
  const end = Date.parse(to)
  const bars: TimeWindow[] = []

  if (range === 'lastHour') {
    for (let t = start; t < end; t += BUCKET_MS) bars.push({ from: iso(t), to: iso(t + BUCKET_MS) })
    return bars
  }

  for (let t = start; t < end;) {
    const next = Math.min(nextLocalHour(t), end)
    bars.push({ from: iso(t), to: iso(next) })
    t = next
  }
  return bars
}

/** 長條的長度（分鐘），用於 tooltip 顯示「15:00～15:25（25 分鐘）」 */
export function windowMinutes(window: TimeWindow): number {
  return (Date.parse(window.to) - Date.parse(window.from)) / MINUTE_MS
}

/**
 * 把一段時間切成小格（邊欄的趨勢）：1 小時以內每 5 分鐘一格，超過時依本地時間的整點每小時一格。
 */
export function splitWindow(window: TimeWindow): TimeWindow[] {
  const start = Date.parse(window.from)
  const end = Date.parse(window.to)
  const slots: TimeWindow[] = []
  if (end - start <= HOUR_MS) {
    for (let t = start; t < end; t += BUCKET_MS)
      slots.push({ from: iso(t), to: iso(Math.min(t + BUCKET_MS, end)) })
    return slots
  }
  for (let t = start; t < end;) {
    const next = Math.min(nextLocalHour(t), end)
    slots.push({ from: iso(t), to: iso(next) })
    t = next
  }
  return slots
}
