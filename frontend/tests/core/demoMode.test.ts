import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  demoStatus: vi.fn(),
  advanceDemo: vi.fn()
}))

vi.mock('@/core/http', () => ({
  DATA_SOURCE: 'api',
  source: {
    load: async () => ({
      topology: { services: [], nodes: [] },
      groups: [],
      dataset: {
        bucketMinutes: 5,
        from: '2026-11-30T05:00:00.000Z',
        to: '2026-12-01T05:00:00.000Z',
        nodeMetrics: [],
        errorCounts: [],
        gaps: []
      }
    }),
    demoStatus: api.demoStatus,
    advanceDemo: api.advanceDemo,
    errorGroups: async () => [],
    summary: async () => null,
    trace: async () => null,
    traceById: async () => null,
    requests: async () => [],
    logs: async () => [],
    analyze: async () => {
      throw new Error('not used')
    },
    latestAnalysis: async () => null,
    subscribe: () => () => undefined
  }
}))

import { useMonitorStore } from '@/stores/modules/useMonitorStore'

describe('R9 Demo 模式', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.demoStatus.mockReset()
    api.advanceDemo.mockReset()
  })

  it('Demo API 開啟時顯示狀態，手動前進後更新時間', async () => {
    api.demoStatus.mockResolvedValue({ enabled: true, now: '2026-12-01T05:00:00.000Z' })
    api.advanceDemo.mockResolvedValue({ enabled: true, now: '2026-12-01T05:05:00.000Z' })
    const store = useMonitorStore()

    await store.init()
    expect(store.demoStatus?.now).toBe('2026-12-01T05:00:00.000Z')

    await store.advanceDemo()
    expect(api.advanceDemo).toHaveBeenCalledOnce()
    expect(store.demoStatus?.now).toBe('2026-12-01T05:05:00.000Z')
    expect(store.demoAdvancing).toBe(false)
  })

  it('正常模式不提供 Demo 狀態', async () => {
    api.demoStatus.mockResolvedValue(null)
    const store = useMonitorStore()

    await store.init()

    expect(store.demoStatus).toBeNull()
  })
})
