import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { DATA_SOURCE, source } from '@/core/http'
import type {
  Analysis,
  AppNotification,
  CollectionResult,
  DemoStatus,
  ErrorCategory,
  ErrorGroup,
  MetricsDataset,
  RequestOrder,
  Severity,
  TimeWindow,
  Topology
} from '@/types'
import { errorCountsIn, gapServicesIn, hasGap, nodeTotalsIn } from '@/utils/aggregate'
import { buildBubbles, latestIncrements } from '@/utils/bubbles'
import { buildCsv, csvFileName } from '@/utils/exportCsv'
import { buildRequestsCsv, requestsCsvFileName } from '@/utils/exportRequestsCsv'
import { mergeCollection } from '@/utils/mergeCollection'
import { buildNotification, chartBar, overviewCards } from '@/utils/overview'
import { entryNodeIds } from '@/utils/propagation'
import {
  buildBars,
  currentNow,
  rangeWindow,
  splitWindow,
  type TimeRangeKey
} from '@/utils/timeRange'
import { buildTopologyView, type ViewFocus } from '@/utils/topologyView'

/** 畫布上目前選取的東西（BDD Feature 4、7） */
export type Selection =
  | { kind: 'none' }
  | { kind: 'error'; groupId: string; nodeId: string | null }
  | { kind: 'node'; nodeId: string }
  | { kind: 'region'; service: string }

const EMPTY_DATASET: MetricsDataset = {
  bucketMinutes: 5,
  from: new Date(0).toISOString(),
  to: new Date(0).toISOString(),
  nodeMetrics: [],
  errorCounts: [],
  gaps: []
}

/**
 * 儀表板的資料與狀態。資料一律經由 src/core/http 的資料來源取得（假資料或 API）。
 */
export const useMonitorStore = defineStore('monitor', () => {
  // ── 資料（init() 載入）──
  const dataSource = DATA_SOURCE
  const ready = ref(false)
  const loadError = ref<string | null>(null)
  const topology = shallowRef<Topology>({ services: [], nodes: [] })
  const groups = shallowRef<ErrorGroup[]>([])
  const groupById = computed(() => new Map(groups.value.map((g) => [g.id, g])))
  const nodeById = computed(() => new Map(topology.value.nodes.map((n) => [n.id, n])))
  const services = computed(() => topology.value.services.map((s) => s.name))
  const entries = computed(() => entryNodeIds(topology.value.nodes))
  const demoStatus = shallowRef<DemoStatus | null>(null)
  const demoAdvancing = ref(false)

  const now = ref(currentNow(new Date()))
  const dataset = shallowRef<MetricsDataset>(EMPTY_DATASET)

  /** 打開儀表板時載入拓撲、錯誤類型、最近 24 小時的資料 */
  async function init() {
    try {
      const [loaded, demo] = await Promise.all([source.load(), source.demoStatus()])
      topology.value = loaded.topology
      groups.value = loaded.groups
      dataset.value = loaded.dataset
      demoStatus.value = demo
      now.value = new Date(loaded.dataset.to)
      ready.value = true
    } catch (error) {
      loadError.value = error instanceof Error ? error.message : String(error)
    }
  }

  /** Demo 時間前進 5 分鐘；新的資料由 SSE 交給 applyCollection()。 */
  async function advanceDemo() {
    if (!demoStatus.value || demoAdvancing.value) return
    demoAdvancing.value = true
    try {
      demoStatus.value = await source.advanceDemo()
    } finally {
      demoAdvancing.value = false
    }
  }

  // ── 時間範圍與選取時段 ──
  const timeRange = ref<TimeRangeKey>('last24Hours')
  const selectedBar = ref<TimeWindow | null>(null)
  const rangeWin = computed(() => rangeWindow(timeRange.value, now.value))
  const bars = computed(() => buildBars(timeRange.value, now.value))
  /** 選取時段：沒有點長條時就是整個時間範圍 */
  const window = computed(() => selectedBar.value ?? rangeWin.value)

  // ── 篩選（BDD Feature 7） ──
  const showBusiness = ref(false)
  const categories = ref<Set<ErrorCategory> | null>(null)
  const severities = ref<Set<Severity> | null>(null)
  const isFiltered = computed(
    () => showBusiness.value || categories.value !== null || severities.value !== null
  )

  // ── 依選取時段計算 ──
  const counts = computed(() => errorCountsIn(dataset.value.errorCounts, window.value))
  const nodeTotals = computed(() => nodeTotalsIn(dataset.value.nodeMetrics, window.value))
  /** 某個時段的泡泡（套用目前的篩選） */
  function bubblesIn(target: TimeWindow) {
    return buildBubbles(
      groups.value,
      errorCountsIn(dataset.value.errorCounts, target),
      nodeTotalsIn(dataset.value.nodeMetrics, target),
      entries.value,
      { showBusiness: showBusiness.value, categories: categories.value }
    ).filter((b) => !severities.value || severities.value.has(b.severity))
  }
  const bubbles = computed(() => bubblesIn(window.value))
  const cards = computed(() =>
    overviewCards(groups.value, counts.value, nodeTotals.value, entries.value)
  )
  const chartBars = computed(() =>
    bars.value.map((bar) => chartBar(bar, dataset.value, groups.value, entries.value))
  )
  const windowHasGap = computed(() => hasGap(window.value, dataset.value.gaps))
  const windowGapServices = computed(() =>
    gapServicesIn(window.value, dataset.value.gaps, services.value)
  )

  function setTimeRange(range: TimeRangeKey) {
    timeRange.value = range
    selectedBar.value = null
  }

  function selectBar(bar: TimeWindow | null) {
    selectedBar.value = bar
  }

  /**
   * 點擊長條（BDD Feature 5、6）：再點一次同一根取消選取；
   * 點的是異常時段時，畫布移到影響的請求數最多的錯誤來源，並開啟它的彈窗。
   */
  function clickBar(index: number) {
    const bar = chartBars.value[index]
    if (!bar) return
    const same =
      selectedBar.value?.from === bar.window.from && selectedBar.value.to === bar.window.to
    selectedBar.value = same ? null : bar.window
    if (!same && bar.isAnomaly) {
      const top = bubblesIn(bar.window)[0]
      if (top) revealBubble(top.key)
    }
  }

  /** 錯誤類型在每根長條的次數（BDD Feature 6：圖表疊加折線） */
  function groupSeries(groupId: string): number[] {
    return bars.value.map((bar) => errorCountsIn(dataset.value.errorCounts, bar).get(groupId) ?? 0)
  }

  /** 邊欄的趨勢：選取時段切成小格後，每一格的次數（和「次數」同一個時段） */
  function groupTrend(groupId: string) {
    return splitWindow(window.value).map((slot) => ({
      window: slot,
      count: errorCountsIn(dataset.value.errorCounts, slot).get(groupId) ?? 0
    }))
  }

  /** 錯誤類型在時段內的時間桶：首次、最後出現與每個時間桶的次數 */
  function groupBuckets(groupId: string, target: TimeWindow = window.value) {
    const from = Date.parse(target.from)
    const to = Date.parse(target.to)
    const buckets = dataset.value.errorCounts
      .filter(
        (b) => b.errorGroupId === groupId && Date.parse(b.start) >= from && Date.parse(b.start) < to
      )
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    return { first: buckets[0]?.start ?? null, last: buckets.at(-1)?.start ?? null, buckets }
  }

  // ── 畫布選取（BDD Feature 3、4） ──
  const selection = ref<Selection>({ kind: 'none' })
  const openBubbleKey = ref<string | null>(null)
  const selectedGroup = computed(() =>
    selection.value.kind === 'error' ? (groupById.value.get(selection.value.groupId) ?? null) : null
  )

  /** 搜尋到的節點：整條鏈路維持原樣 2 秒（BDD Feature 7） */
  const searchNodeId = ref<string | null>(null)
  let searchTimer: ReturnType<typeof setTimeout> | undefined

  function flashNode(nodeId: string) {
    clearTimeout(searchTimer)
    searchNodeId.value = nodeId
    searchTimer = setTimeout(() => (searchNodeId.value = null), 2000)
  }

  const focus = computed<ViewFocus>(() => {
    const current = selection.value
    if (current.kind === 'error' && selectedGroup.value)
      return { kind: 'error', group: selectedGroup.value, nodeId: current.nodeId }
    if (current.kind === 'node' || current.kind === 'region') return current
    if (searchNodeId.value) return { kind: 'node', nodeId: searchNodeId.value }
    return { kind: 'none' }
  })
  const topologyView = computed(() =>
    buildTopologyView(topology.value.nodes, nodeTotals.value, focus.value)
  )

  function openBubble(key: string | null) {
    openBubbleKey.value = key
  }

  /** 要求畫布移到這些節點（ServiceFlow 監聽）；seq 讓同樣的目標也能再觸發 */
  const panTarget = ref<{ nodeIds: string[]; seq: number } | null>(null)
  function panTo(nodeIds: string[]) {
    panTarget.value = { nodeIds, seq: (panTarget.value?.seq ?? 0) + 1 }
  }

  const locationNodes = (key: string) => key.split('>')

  /** 畫布移到泡泡，並開啟它的彈窗（錯誤來源清單、點擊異常時段） */
  function revealBubble(key: string) {
    if (selection.value.kind !== 'none') selection.value = { kind: 'none' }
    panTo(locationNodes(key))
    openBubbleKey.value = key
  }

  /** 滑鼠移到長條上時，這些泡泡短暫放大並閃爍（BDD Feature 6） */
  const pulseKeys = ref<Set<string>>(new Set())
  function pulseBubbles(keys: string[]) {
    pulseKeys.value = new Set(keys)
  }

  /** 點通知時，相關的泡泡發光 3 秒（BDD Feature 9） */
  const glowKeys = ref<Set<string>>(new Set())
  let glowTimer: ReturnType<typeof setTimeout> | undefined
  function glowBubbles(keys: string[]) {
    clearTimeout(glowTimer)
    glowKeys.value = new Set(keys)
    glowTimer = setTimeout(() => (glowKeys.value = new Set()), 3000)
  }

  /** 置中：ServiceFlow 監聽這個數字 */
  const centerSeq = ref(0)
  function requestCenter() {
    centerSeq.value++
  }

  function selectError(groupId: string) {
    openBubbleKey.value = null
    selection.value = { kind: 'error', groupId, nodeId: null }
    const group = groupById.value.get(groupId)
    if (!group) return
    const ids = group.propagationPath.map((step) => step.nodeId)
    if (group.location.type === 'call') ids.push(group.location.calleeId)
    panTo(ids)
  }

  /** 已選取錯誤時，點路徑上的節點會深入看它；點其他節點改看那個節點 */
  function selectNode(nodeId: string) {
    openBubbleKey.value = null
    const group = selectedGroup.value
    if (group && group.propagationPath.some((step) => step.nodeId === nodeId)) {
      selection.value = { kind: 'error', groupId: group.id, nodeId }
      return
    }
    selection.value = { kind: 'node', nodeId }
  }

  function selectRegion(service: string) {
    openBubbleKey.value = null
    selection.value = { kind: 'region', service }
  }

  function clearSelection() {
    openBubbleKey.value = null
    selection.value = { kind: 'none' }
  }

  // ── 收集與通知（BDD Feature 9） ──
  const notifications = ref<AppNotification[]>([])
  const latestCollection = shallowRef<CollectionResult | null>(null)
  const unreadCount = computed(() => notifications.value.filter((n) => !n.read).length)
  const increments = computed(() =>
    latestIncrements(latestCollection.value, window.value, groups.value)
  )

  async function applyCollection(result: CollectionResult) {
    // 出現沒看過的錯誤類型時，先重新取得錯誤類型（docs/spec/backend.md 7.3）
    if (result.errorCounts.some((c) => !groupById.value.has(c.errorGroupId)))
      groups.value = await source.errorGroups()
    if (!result.isBackfill && Date.parse(result.to) > now.value.getTime())
      now.value = new Date(result.to)
    dataset.value = mergeCollection(
      dataset.value,
      result,
      rangeWindow('last24Hours', now.value).from
    )
    if (!result.isBackfill) latestCollection.value = result
    notifications.value.unshift(
      buildNotification(crypto.randomUUID(), result, groups.value, services.value)
    )
  }

  function resetFilter() {
    showBusiness.value = false
    categories.value = null
    severities.value = null
  }

  /**
   * 點擊通知（BDD Feature 9）：選取時段切換為這次收集涵蓋的時段，相關的泡泡發光，標為已讀。
   * 篩選把相關的泡泡藏起來時，先清除篩選；回傳是否清除了篩選，讓畫面顯示提示。
   */
  function openNotification(id: string): boolean {
    const target = notifications.value.find((n) => n.id === id)
    if (!target) return false
    target.read = true
    clearSelection()
    selectedBar.value = { from: target.from, to: target.to }
    const visible = bubblesIn(target).filter((b) => b.systemCount > 0)
    let cleared = false
    if (isFiltered.value && visible.length < target.sourceCount) {
      resetFilter()
      cleared = true
    }
    const keys = bubblesIn(target)
      .filter((b) => b.systemCount > 0)
      .map((b) => b.key)
    if (keys.length) {
      glowBubbles(keys)
      panTo(keys.flatMap(locationNodes))
    }
    return cleared
  }

  /** 匯出目前選取時段的 CSV（BDD Feature 8） */
  function exportCsv(): { name: string; content: string } {
    return {
      name: csvFileName(window.value),
      content: buildCsv(
        window.value,
        groups.value,
        dataset.value.errorCounts,
        topology.value.nodes,
        entries.value,
        categories.value
      )
    }
  }

  function markRead(id: string) {
    const target = notifications.value.find((n) => n.id === id)
    if (target) target.read = true
  }

  function markAllRead() {
    notifications.value.forEach((n) => (n.read = true))
  }

  /** 開始接收收集結果（假資料：每 5 分鐘產生；API：SSE）。回傳停止函式 */
  function startCollecting(): () => void {
    return source.subscribe((result) => void applyCollection(result))
  }

  // ── 邊欄的細節（點開錯誤時才向資料來源取得）──

  /** 邊欄的統計摘要、代表性的一筆、最近 5 筆 log（BDD Feature 4） */
  async function errorDetail(groupId: string) {
    const w = window.value
    const [summary, representative, logs] = await Promise.all([
      source.summary(groupId, w, dataset.value),
      source.trace(groupId, 'representative', w, dataset.value),
      source.logs(groupId, w, dataset.value)
    ])
    return { summary, representative, logs }
  }

  /** 最慢／最快 10 筆（rules.md 第 8 章） */
  function requestList(groupId: string, order: Exclude<RequestOrder, 'time'>) {
    return source.requests(groupId, order, 10, window.value, dataset.value)
  }

  // ── AI 分析（BDD Feature 4）：結果存在後端（保留 7 天），打開邊欄時取最近一次的分析 ──
  /** 以目前的選取時段分析 */
  function analyze(groupId: string, refresh = false): Promise<Analysis> {
    return source.analyze(groupId, window.value, refresh)
  }

  /** 最近一次的分析（任何時段）；不呼叫 LLM */
  function latestAnalysis(groupId: string): Promise<Analysis | null> {
    return source.latestAnalysis(groupId)
  }

  /** 清單中點擊的那一筆 */
  function traceById(groupId: string, requestId: string) {
    return source.traceById(groupId, requestId, window.value, dataset.value)
  }

  /** 匯出這個錯誤類型在選取時段內的全部請求（BDD Feature 4「匯出請求明細」） */
  async function exportRequests(groupId: string): Promise<{ name: string; content: string }> {
    const group = groupById.value.get(groupId)!
    const all = await source.requests(groupId, 'time', 5000, window.value, dataset.value)
    return {
      name: requestsCsvFileName(window.value),
      content: buildRequestsCsv(all, group, topology.value.nodes)
    }
  }

  return {
    dataSource,
    ready,
    loadError,
    init,
    topology,
    groups,
    groupById,
    nodeById,
    services,
    entries,
    demoStatus,
    demoAdvancing,
    advanceDemo,
    now,
    dataset,
    timeRange,
    selectedBar,
    bars,
    window,
    showBusiness,
    categories,
    severities,
    isFiltered,
    counts,
    nodeTotals,
    bubbles,
    cards,
    chartBars,
    windowHasGap,
    windowGapServices,
    setTimeRange,
    selectBar,
    clickBar,
    bubblesIn,
    groupSeries,
    groupTrend,
    groupBuckets,
    panTarget,
    panTo,
    revealBubble,
    pulseKeys,
    pulseBubbles,
    glowKeys,
    centerSeq,
    requestCenter,
    resetFilter,
    openNotification,
    exportCsv,
    selection,
    openBubbleKey,
    selectedGroup,
    searchNodeId,
    flashNode,
    topologyView,
    openBubble,
    selectError,
    selectNode,
    selectRegion,
    clearSelection,
    notifications,
    latestCollection,
    unreadCount,
    increments,
    applyCollection,
    markRead,
    markAllRead,
    startCollecting,
    errorDetail,
    requestList,
    traceById,
    exportRequests,
    analyze,
    latestAnalysis
  }
})
