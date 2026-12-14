import { BUCKET_MINUTES } from '@/constants/thresholds'

/**
 * 劇本一律寫台灣時間（UTC+8）的「時:分」（mock-scenario 原則 2）。
 * 用固定的時差換算，不依賴執行環境的時區，測試在哪裡跑結果都一樣。
 */
const TAIPEI_OFFSET_MS = 8 * 60 * 60_000

export const BUCKET_MS = BUCKET_MINUTES * 60_000

/** 時段，to 不含，例如 { from: '14:00', to: '15:00' } */
export interface ClockWindow {
  from: string
  to: string
}

export function toMinutes(clock: string): number {
  const [hour, minute] = clock.split(':').map(Number)
  return hour * 60 + minute
}

/** 台灣時間的「一天中的第幾分鐘」 */
export function taipeiMinutes(date: Date): number {
  const shifted = new Date(date.getTime() + TAIPEI_OFFSET_MS)
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
}

export function taipeiHour(date: Date): number {
  return Math.floor(taipeiMinutes(date) / 60)
}

export function inWindow(date: Date, window: ClockWindow): boolean {
  const minutes = taipeiMinutes(date)
  return minutes >= toMinutes(window.from) && minutes < toMinutes(window.to)
}

export function floorToBucket(date: Date): Date {
  return new Date(Math.floor(date.getTime() / BUCKET_MS) * BUCKET_MS)
}

/**
 * 把「時:分」對應到 [rangeFrom, rangeTo) 之間最近的一次，回傳 UTC 時間。
 * 範圍內沒有時回傳 null。
 */
export function clockToDate(clock: string, rangeFrom: Date, rangeTo: Date): Date | null {
  const dayMs = 24 * 60 * 60_000
  const shiftedEnd = new Date(rangeTo.getTime() + TAIPEI_OFFSET_MS)
  const dayStartShifted = Date.UTC(
    shiftedEnd.getUTCFullYear(),
    shiftedEnd.getUTCMonth(),
    shiftedEnd.getUTCDate()
  )
  for (let offset = 0; offset <= 2; offset++) {
    const candidate =
      dayStartShifted - offset * dayMs + toMinutes(clock) * 60_000 - TAIPEI_OFFSET_MS
    if (candidate >= rangeFrom.getTime() && candidate < rangeTo.getTime())
      return new Date(candidate)
  }
  return null
}
