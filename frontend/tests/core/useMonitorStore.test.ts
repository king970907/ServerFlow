import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import type { CollectionResult } from '@/types'

describe('useMonitorStore', () => {
  // 測試環境沒有設定 VITE_DATA_SOURCE：資料來源是前端假資料
  beforeEach(async () => {
    setActivePinia(createPinia())
    await useMonitorStore().init()
  })

  it('init 之後資料已載入', () => {
    const store = useMonitorStore()
    expect(store.ready).toBe(true)
    expect(store.dataSource).toBe('mock')
    expect(store.topology.nodes).toHaveLength(12)
  })

  it('切換時間範圍時清除選取的長條', () => {
    const store = useMonitorStore()
    store.selectBar(store.bars[0])
    store.setTimeRange('lastHour')
    expect(store.selectedBar).toBeNull()
    expect(store.bars).toHaveLength(12)
  })

  it('已選取錯誤時，點路徑上的節點會留在錯誤裡；點路徑外的節點改看那個節點', () => {
    const store = useMonitorStore()
    const group = store.groups.find((g) => g.propagationPath.length > 1)!
    store.selectError(group.id)
    const onPath = group.propagationPath[1].nodeId
    store.selectNode(onPath)
    expect(store.selection).toEqual({ kind: 'error', groupId: group.id, nodeId: onPath })

    const offPath = store.topology.nodes.find(
      (n) => !group.propagationPath.some((s) => s.nodeId === n.id)
    )!
    store.selectNode(offPath.id)
    expect(store.selection).toEqual({ kind: 'node', nodeId: offPath.id })
  })

  it('收到收集結果時新增一則未讀通知，並更新「現在」', async () => {
    const store = useMonitorStore()
    const from = store.now.toISOString()
    const to = new Date(store.now.getTime() + 5 * 60_000).toISOString()
    const result: CollectionResult = {
      collectedAt: to,
      isBackfill: false,
      bucketMinutes: 5,
      from,
      to,
      nodeMetrics: [],
      errorCounts: [],
      gaps: []
    }
    await store.applyCollection(result)
    expect(store.notifications).toHaveLength(1)
    expect(store.unreadCount).toBe(1)
    expect(store.now.toISOString()).toBe(to)
    store.markAllRead()
    expect(store.unreadCount).toBe(0)
  })

  it('收到新的收集結果時，選取時段往前移，但不算使用者切換時段（邊欄的操作不被重設）', async () => {
    // 邊欄只在 timeRange、selectedBar 改變時重設排序與點選的那一筆（ErrorDetail.vue）
    const store = useMonitorStore()
    const before = { ...store.window }
    const from = store.now.toISOString()
    const to = new Date(store.now.getTime() + 5 * 60_000).toISOString()
    await store.applyCollection({
      collectedAt: to,
      isBackfill: false,
      bucketMinutes: 5,
      from,
      to,
      nodeMetrics: [],
      errorCounts: [],
      gaps: []
    })
    expect(store.window.to).not.toBe(before.to)
    expect(store.timeRange).toBe('last24Hours')
    expect(store.selectedBar).toBeNull()
  })
})
