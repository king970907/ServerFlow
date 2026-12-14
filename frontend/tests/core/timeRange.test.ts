import { describe, expect, it } from 'vitest'
import { buildBars, currentNow, splitWindow, windowMinutes } from '@/utils/timeRange'

/** 本地時間 2026-11-27 的時:分 */
const at = (hour: number, minute: number, day = 27) => new Date(2026, 10, day, hour, minute)
const local = (iso: string) => {
  const d = new Date(iso)
  return `${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

describe('R5.1 時間範圍與長條', () => {
  it('R5.1 實際時間 15:27 時，「現在」是 15:25', () => {
    expect(currentNow(at(15, 27)).getTime()).toBe(at(15, 25).getTime())
  })

  it('R5.1 現在 15:00、最近 1 小時：12 根，14:00～14:55，每根 5 分鐘', () => {
    const bars = buildBars('lastHour', at(15, 0))
    expect(bars).toHaveLength(12)
    expect(local(bars[0].from)).toBe('27 14:00')
    expect(local(bars[11].from)).toBe('27 14:55')
    expect(bars.every((bar) => windowMinutes(bar) === 5)).toBe(true)
  })

  it('R5.1 現在 15:25、最近 1 小時：12 根，14:25～15:20', () => {
    const bars = buildBars('lastHour', at(15, 25))
    expect(bars).toHaveLength(12)
    expect(local(bars[0].from)).toBe('27 14:25')
    expect(local(bars[11].from)).toBe('27 15:20')
  })

  it('R5.1 現在 15:00、最近 24 小時：24 根完整的 1 小時，第一根是昨天 15:00～16:00', () => {
    const bars = buildBars('last24Hours', at(15, 0))
    expect(bars).toHaveLength(24)
    expect(bars.every((bar) => windowMinutes(bar) === 60)).toBe(true)
    expect([local(bars[0].from), local(bars[0].to)]).toEqual(['26 15:00', '26 16:00'])
  })

  it('R5.1 現在 15:25、最近 24 小時：25 根，頭 35 分鐘、尾 25 分鐘', () => {
    const bars = buildBars('last24Hours', at(15, 25))
    expect(bars).toHaveLength(25)
    expect([local(bars[0].from), local(bars[0].to)]).toEqual(['26 15:25', '26 16:00'])
    expect(windowMinutes(bars[0])).toBe(35)
    expect([local(bars[24].from), local(bars[24].to)]).toEqual(['27 15:00', '27 15:25'])
    expect(windowMinutes(bars[24])).toBe(25)
  })

  it('R5.1 現在 15:25 點擊最後一根，選取時段為 15:00～15:25（不是 15:00～16:00）', () => {
    const last = buildBars('last24Hours', at(15, 25)).at(-1)!
    expect([local(last.from), local(last.to)]).toEqual(['27 15:00', '27 15:25'])
  })

  it('R5.1 點擊 14:00 的長條，選取時段為 14:00～15:00', () => {
    const bar = buildBars('last24Hours', at(15, 25)).find((b) => local(b.from) === '27 14:00')!
    expect(local(bar.to)).toBe('27 15:00')
  })
})

describe('邊欄趨勢的格子', () => {
  it('1 小時以內每 5 分鐘一格；超過時依整點每小時一格', () => {
    const hour = { from: at(14, 0).toISOString(), to: at(15, 0).toISOString() }
    expect(splitWindow(hour)).toHaveLength(12)
    const day = { from: at(15, 25, 26).toISOString(), to: at(15, 25).toISOString() }
    const slots = splitWindow(day)
    expect(slots).toHaveLength(25)
    expect(windowMinutes(slots[0])).toBe(35)
  })
})
