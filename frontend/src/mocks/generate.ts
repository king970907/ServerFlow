import { BUCKET_MINUTES } from '@/constants/thresholds'
import {
  ERROR_KIND_META,
  type CollectionResult,
  type DataGap,
  type ErrorCountBucket,
  type ErrorGroup,
  type MetricsDataset,
  type NodeMetricBucket
} from '@/types'
import {
  BUCKET_MS,
  clockToDate,
  floorToBucket,
  inWindow,
  taipeiHour,
  taipeiMinutes,
  toMinutes
} from './clock'
import { noise, randomFor } from './random'
import {
  BASE_P95_MS,
  COLLECTOR_OFFLINE,
  DOWNSTREAM,
  ENTRY_REQUESTS,
  ERROR_RULES,
  HOURLY_TRAFFIC,
  LATENCY_WINDOWS,
  NO_TRAFFIC,
  SOURCE_OFFLINE
} from './scenario'
import { MOCK_TOPOLOGY } from './topology'

/**
 * 依劇本（scenario.ts）產生時間序列與收集結果。
 * 同一個時間桶永遠產生同樣的數字（mock-scenario 原則 1）。
 */

export const MOCK_ERROR_GROUPS: ErrorGroup[] = ERROR_RULES.map((rule) => rule.group)

const nodeById = new Map(MOCK_TOPOLOGY.nodes.map((n) => [n.id, n]))
const COLLECTION_DELAY_MS = 8_000

const isErrorKind = (group: ErrorGroup) => ERROR_KIND_META[group.kind].isError

/** 錯誤發生位置用來計算請求數的節點：呼叫失敗以呼叫端為準（rules.md 6.2） */
export function locationNodeId(group: ErrorGroup): string {
  return group.location.type === 'node' ? group.location.nodeId : group.location.callerId
}

// ── 沒有資料的時段 ──

/** 時間桶中「收集程式遺失 log」以外的比例：1 = 完整、0 = 完全沒有 */
function collectorCoverage(start: Date): number {
  const bucketFrom = taipeiMinutes(start)
  const lostFrom = toMinutes(COLLECTOR_OFFLINE.from)
  const lostTo = toMinutes(COLLECTOR_OFFLINE.lostUntil)
  const overlap = Math.max(
    0,
    Math.min(bucketFrom + BUCKET_MINUTES, lostTo) - Math.max(bucketFrom, lostFrom)
  )
  return (BUCKET_MINUTES - overlap) / BUCKET_MINUTES
}

function isServiceOffline(start: Date, service: string): boolean {
  return SOURCE_OFFLINE.some((w) => w.service === service && inWindow(start, w))
}

/**
 * 收集時間點（時間桶的結束）是否落在收集程式斷線期間。
 * 斷線開始的那一刻（18:00）的收集已經完成，所以不含起點。
 */
function isOfflineBoundary(boundary: Date): boolean {
  const minutes = taipeiMinutes(boundary)
  return minutes > toMinutes(COLLECTOR_OFFLINE.from) && minutes < toMinutes(COLLECTOR_OFFLINE.to)
}

/** 斷線後第一個收集時間點（補收的時間） */
function recoveryBoundary(offlineBoundary: Date): Date {
  let next = new Date(offlineBoundary.getTime() + BUCKET_MS)
  while (isOfflineBoundary(next)) next = new Date(next.getTime() + BUCKET_MS)
  return next
}

/** 這個時間桶在 now 之前是否已經收集（含補收） */
function isCollected(bucketStart: Date, now: Date): boolean {
  const boundary = new Date(bucketStart.getTime() + BUCKET_MS)
  if (boundary.getTime() > now.getTime()) return false
  if (!isOfflineBoundary(boundary)) return true
  return recoveryBoundary(boundary).getTime() <= now.getTime()
}

/** [from, to) 之間的 gaps；尚未補收的時間桶整段算沒有資料 */
function gapsBetween(from: Date, to: Date, now: Date): DataGap[] {
  const gaps: DataGap[] = []

  const lostFrom = clockToDate(COLLECTOR_OFFLINE.from, from, to)
  if (lostFrom) {
    const lostUntil = new Date(
      lostFrom.getTime() +
        (toMinutes(COLLECTOR_OFFLINE.lostUntil) - toMinutes(COLLECTOR_OFFLINE.from)) * 60_000
    )
    const bucketEnd = new Date(lostFrom.getTime() + BUCKET_MS)
    const recovered = isCollected(lostFrom, now)
    gaps.push({
      from: lostFrom.toISOString(),
      to: (recovered ? lostUntil : bucketEnd).toISOString(),
      service: null,
      reason: 'collector_offline'
    })
  }

  for (const window of SOURCE_OFFLINE) {
    const start = clockToDate(window.from, from, to)
    if (!start) continue
    const end = new Date(start.getTime() + (toMinutes(window.to) - toMinutes(window.from)) * 60_000)
    gaps.push({
      from: start.toISOString(),
      to: end.toISOString(),
      service: window.service,
      reason: 'source_offline'
    })
  }

  return gaps.filter((g) => g.from < to.toISOString() && g.to > from.toISOString())
}

// ── 單一時間桶 ──

interface BucketData {
  nodeMetrics: NodeMetricBucket[]
  errorCounts: ErrorCountBucket[]
}

function computeRequests(start: Date, coverage: number): Map<string, number> {
  const key = start.toISOString()
  const cache = new Map<string, number>()

  const resolve = (nodeId: string): number => {
    const cached = cache.get(nodeId)
    if (cached !== undefined) return cached
    let value = 0
    if (NO_TRAFFIC.some((w) => w.nodeIds.includes(nodeId) && inWindow(start, w))) {
      value = 0
    } else if (nodeId in ENTRY_REQUESTS) {
      value =
        ENTRY_REQUESTS[nodeId] *
        HOURLY_TRAFFIC[taipeiHour(start)] *
        noise(`${key}:${nodeId}`) *
        coverage
    } else {
      value = (DOWNSTREAM[nodeId] ?? []).reduce((sum, d) => sum + resolve(d.from) * d.ratio, 0)
    }
    value = Math.round(value)
    cache.set(nodeId, value)
    return value
  }

  MOCK_TOPOLOGY.nodes.forEach((n) => resolve(n.id))
  return cache
}

function computeP95(nodeId: string, start: Date): number {
  const override = LATENCY_WINDOWS.find((w) => inWindow(start, w) && nodeId in w.p95Ms)
  const base = override ? override.p95Ms[nodeId] : BASE_P95_MS[nodeId]
  return Math.round(base * noise(`${start.toISOString()}:${nodeId}:p95`))
}

export function computeBucket(start: Date): BucketData {
  const coverage = collectorCoverage(start)
  if (coverage === 0) return { nodeMetrics: [], errorCounts: [] }

  const key = start.toISOString()
  const requests = computeRequests(start, coverage)
  const offline = (nodeId: string) => isServiceOffline(start, nodeById.get(nodeId)?.service ?? '')

  const counts = new Map<string, number>()
  for (const rule of ERROR_RULES) {
    const reqNodeId = locationNodeId(rule.group)
    if (offline(reqNodeId)) continue
    const nodeRequests = requests.get(reqNodeId) ?? 0
    const fixed = rule.fixed?.find((f) => toMinutes(f.at) === taipeiMinutes(start))
    let count: number
    if (fixed) {
      count = Math.min(fixed.count, nodeRequests)
    } else {
      const window = rule.windows?.find((w) => inWindow(start, w))
      const rate = window ? window.rate : (rule.baseRate ?? 0)
      // 隨機進位：期望值 0.3 時，約 3 成的時間桶出現 1 次，讓很低的比例也會偶爾發生
      const expected = nodeRequests * rate * noise(`${key}:${rule.group.id}`)
      const roundUp = randomFor(`${key}:${rule.group.id}:round`) < expected - Math.floor(expected)
      count = Math.floor(expected) + (roundUp ? 1 : 0)
    }
    if (count > 0) counts.set(rule.group.id, count)
  }

  // errors：回傳系統錯誤的請求數（rules.md 3.7）。結帳流程皆為依序呼叫，一個請求最多一個錯誤來源，相加不會重複
  const nodeErrors = new Map<string, number>()
  for (const group of MOCK_ERROR_GROUPS) {
    const count = counts.get(group.id)
    if (!count || !isErrorKind(group)) continue
    for (const step of group.propagationPath) {
      nodeErrors.set(step.nodeId, (nodeErrors.get(step.nodeId) ?? 0) + count)
    }
  }

  const nodeMetrics: NodeMetricBucket[] = MOCK_TOPOLOGY.nodes
    .filter((n) => !offline(n.id))
    .map((n) => {
      const nodeRequests = requests.get(n.id) ?? 0
      return {
        nodeId: n.id,
        start: key,
        requests: nodeRequests,
        errors: Math.min(nodeErrors.get(n.id) ?? 0, nodeRequests),
        p95Ms: nodeRequests === 0 ? null : computeP95(n.id, start)
      }
    })

  return {
    nodeMetrics,
    errorCounts: [...counts].map(([errorGroupId, count]) => ({ errorGroupId, start: key, count }))
  }
}

// ── 對外函式 ──

/** 最近 hours 小時的歷史資料（打開儀表板時載入）；只包含 now 之前已收集的時間桶 */
export function generateMetrics(now: Date, hours = 24): MetricsDataset {
  const to = floorToBucket(now)
  const from = new Date(to.getTime() - hours * 60 * 60_000)
  const nodeMetrics: NodeMetricBucket[] = []
  const errorCounts: ErrorCountBucket[] = []

  for (let t = from.getTime(); t < to.getTime(); t += BUCKET_MS) {
    const start = new Date(t)
    if (!isCollected(start, now)) continue
    const bucket = computeBucket(start)
    nodeMetrics.push(...bucket.nodeMetrics)
    errorCounts.push(...bucket.errorCounts)
  }

  return {
    bucketMinutes: BUCKET_MINUTES,
    from: from.toISOString(),
    to: to.toISOString(),
    nodeMetrics,
    errorCounts,
    gaps: gapsBetween(from, to, now)
  }
}

function toCollectionResult(
  bucketStart: Date,
  collectedAt: Date,
  isBackfill: boolean
): CollectionResult {
  const bucket = computeBucket(bucketStart)
  const bucketEnd = new Date(bucketStart.getTime() + BUCKET_MS)
  return {
    collectedAt: collectedAt.toISOString(),
    isBackfill,
    bucketMinutes: BUCKET_MINUTES,
    from: bucketStart.toISOString(),
    to: bucketEnd.toISOString(),
    nodeMetrics: bucket.nodeMetrics,
    errorCounts: bucket.errorCounts,
    gaps: gapsBetween(bucketStart, bucketEnd, collectedAt)
  }
}

/**
 * 在 at 這個時間點收集時推送的資料（demo 每 5 分鐘一次）。
 * - 一般情況：1 筆，涵蓋剛結束的 1 個時間桶
 * - 收集程式斷線中：0 筆
 * - 斷線後第一次收集：剛結束的時間桶 + 補收之前漏掉的時間桶（isBackfill: true）
 */
export function createCollectionResults(at: Date): CollectionResult[] {
  const boundary = floorToBucket(at)
  if (isOfflineBoundary(boundary)) return []

  const collectedAt = new Date(boundary.getTime() + COLLECTION_DELAY_MS)
  const results = [toCollectionResult(new Date(boundary.getTime() - BUCKET_MS), collectedAt, false)]

  let previous = new Date(boundary.getTime() - BUCKET_MS)
  const missed: Date[] = []
  while (isOfflineBoundary(previous)) {
    missed.unshift(new Date(previous.getTime() - BUCKET_MS))
    previous = new Date(previous.getTime() - BUCKET_MS)
  }
  missed.forEach((start) => results.push(toCollectionResult(start, collectedAt, true)))
  return results
}
