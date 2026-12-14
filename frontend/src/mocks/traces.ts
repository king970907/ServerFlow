import {
  ERROR_KIND_META,
  type ErrorGroup,
  type LogEntry,
  type MetricsDataset,
  type RequestListItem,
  type RequestOrder,
  type RequestTrace,
  type TracePick,
  type TraceSpan,
  type TraceSummary
} from '@/types'
import { BUCKET_MS } from './clock'
import { MOCK_ERROR_GROUPS, locationNodeId } from './generate'
import { createRandom, hashString, noise } from './random'
import { BASE_P95_MS, ERROR_RULES } from './scenario'
import { CALL_ORDER, MOCK_TOPOLOGY } from './topology'

/**
 * 請求追蹤與 log（data-model 第 5 章、rules.md 第 8 章）。
 * 每個錯誤次數都對應到一個「假的請求」，耗時依 scenario.ts 的 TraceProfile 產生。
 */

interface MockRequest {
  seed: string
  occurredAt: Date
  durationMs: number
  fastFail: boolean
}

const groupById = new Map(MOCK_ERROR_GROUPS.map((g) => [g.id, g]))
const profileById = new Map(ERROR_RULES.map((r) => [r.group.id, r.trace]))
const nodeById = new Map(MOCK_TOPOLOGY.nodes.map((n) => [n.id, n]))

function requestsInRange(
  dataset: MetricsDataset,
  errorGroupId: string,
  from: Date,
  to: Date
): MockRequest[] {
  const profile = profileById.get(errorGroupId)
  if (!profile) return []
  const fromIso = from.toISOString()
  const toIso = to.toISOString()
  const requests: MockRequest[] = []

  for (const bucket of dataset.errorCounts) {
    if (bucket.errorGroupId !== errorGroupId || bucket.start < fromIso || bucket.start >= toIso)
      continue
    for (let i = 0; i < bucket.count; i++) {
      const seed = `${errorGroupId}:${bucket.start}:${i}`
      const random = createRandom(hashString(seed))
      const fastFail = !!profile.fastFail && random() < profile.fastFail.ratio
      const base = fastFail ? profile.fastFail!.durationMs : profile.durationMs
      const jitter = fastFail ? base * 0.3 : profile.jitterMs
      requests.push({
        seed,
        occurredAt: new Date(new Date(bucket.start).getTime() + Math.floor(random() * BUCKET_MS)),
        durationMs: Math.max(1, Math.round(base + (random() * 2 - 1) * jitter)),
        fastFail
      })
    }
  }
  return requests
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

/** 統計摘要（data-model 5.1）；範圍內沒有請求時為 null */
export function buildTraceSummary(
  dataset: MetricsDataset,
  errorGroupId: string,
  from: Date,
  to: Date
): TraceSummary | null {
  const group = groupById.get(errorGroupId)
  if (!group) return null
  // 耗時一律用整筆請求的總耗時，和清單、瀑布圖一致
  const durations = requestsInRange(dataset, errorGroupId, from, to)
    .map((r) => totalMs(group, r))
    .sort((a, b) => a - b)
  if (durations.length === 0) return null
  return {
    errorGroupId,
    from: from.toISOString(),
    to: to.toISOString(),
    count: durations.length,
    medianMs: median(durations),
    minMs: durations[0],
    maxMs: durations[durations.length - 1]
  }
}

/** 整筆請求的總耗時（入口那一段） */
function totalMs(group: ErrorGroup, request: MockRequest): number {
  return buildSpans(group, request)[0].durationMs
}

/** 依挑選方式挑出一筆（rules.md 第 8 章）；同分時取較晚發生的 */
function pickRequest(group: ErrorGroup, requests: MockRequest[], pick: TracePick): MockRequest {
  const total = new Map(requests.map((r) => [r, totalMs(group, r)]))
  const sortedDurations = [...total.values()].sort((a, b) => a - b)
  const mid = median(sortedDurations)
  const score = (r: MockRequest) =>
    pick === 'slowest'
      ? -total.get(r)!
      : pick === 'fastest'
        ? total.get(r)!
        : Math.abs(total.get(r)! - mid)
  return [...requests].sort(
    (a, b) => score(a) - score(b) || b.occurredAt.getTime() - a.occurredAt.getTime()
  )[0]
}

/** 從某個節點往上找到入口節點（parents 為 [] 的節點） */
function entryOf(nodeId: string): string {
  let current = nodeId
  while ((nodeById.get(current)?.parents.length ?? 0) > 0)
    current = nodeById.get(current)!.parents[0]
  return current
}

function requestId(seed: string): string {
  const random = createRandom(hashString(`${seed}:id`))
  return Array.from({ length: 8 }, () => Math.floor(random() * 16).toString(16)).join('')
}

/**
 * 依呼叫順序展開一筆請求（rules.md 3.6：依序呼叫，路徑上的節點遇到下游失敗就不再往下呼叫）。
 */
function buildSpans(group: ErrorGroup, request: MockRequest): TraceSpan[] {
  const pathStatus = new Map(group.propagationPath.map((s) => [s.nodeId, s.statusCode]))
  const originId = group.propagationPath[0].nodeId
  const call = group.location.type === 'call' ? group.location : null
  const countsAsError = ERROR_KIND_META[group.kind].isError
  const spans: TraceSpan[] = []

  const visit = (nodeId: string, parentId: string | null, startMs: number): TraceSpan => {
    const onPath = pathStatus.has(nodeId)
    const isOrigin = nodeId === originId
    const span: TraceSpan = {
      id: `s${spans.length + 1}`,
      parentId,
      nodeId,
      startMs,
      durationMs: 0,
      statusCode: 200,
      errorCode: null,
      isError: onPath && countsAsError,
      isOrigin
    }
    spans.push(span)

    let cursor = startMs + 2
    if (!isOrigin || call) {
      for (const childId of CALL_ORDER[nodeId] ?? []) {
        if (call && nodeId === call.callerId && childId === call.calleeId) {
          // 被呼叫端沒有回應：沒有它的 span，呼叫端等到逾時
          cursor += request.durationMs
          break
        }
        const child = visit(childId, span.id, cursor)
        cursor = child.startMs + child.durationMs + 1
        if (child.isError && onPath) break
      }
    }

    if (isOrigin && !call) {
      span.durationMs = request.durationMs
    } else {
      const own = Math.round(BASE_P95_MS[nodeId] * 0.5 * noise(`${request.seed}:${nodeId}`))
      span.durationMs = Math.max(cursor - startMs + 2, own)
    }

    if (onPath) {
      // 錯誤來源一定有回應：逾時照路徑回 504，很快被拒絕（連線池滿了）回 503（data-model 5.3）
      span.statusCode = isOrigin && request.fastFail ? 503 : (pathStatus.get(nodeId) ?? 500)
      span.errorCode = isOrigin
        ? request.fastFail
          ? (profileById.get(group.id)?.fastFail?.errorCode ?? group.errorCode)
          : group.errorCode
        : 'DOWNSTREAM_FAILED'
    }
    return span
  }

  // 從傳播路徑最上層的節點往上找入口；同一個來源往不同方向傳播時，入口不同（rules.md 3.5）
  const lastOnPath = group.propagationPath[group.propagationPath.length - 1].nodeId
  visit(entryOf(lastOnPath), null, 0)
  return spans
}

/** 挑出的一筆請求（data-model 5.2）；範圍內沒有請求時為 null */
export function buildRequestTrace(
  dataset: MetricsDataset,
  errorGroupId: string,
  pick: TracePick,
  from: Date,
  to: Date
): RequestTrace | null {
  const group = groupById.get(errorGroupId)
  const requests = requestsInRange(dataset, errorGroupId, from, to)
  if (!group || requests.length === 0) return null
  const request = pickRequest(group, requests, pick)
  const spans = buildSpans(group, request)
  return {
    requestId: requestId(request.seed),
    errorGroupId,
    pick,
    occurredAt: request.occurredAt.toISOString(),
    totalMs: spans[0].durationMs,
    spans
  }
}

/** 把正規化的訊息還原成原始 log 訊息 */
function rawMessage(message: string, request: MockRequest): string {
  const random = createRandom(hashString(`${request.seed}:msg`))
  return message
    .replace(/<N>/g, () =>
      String(request.durationMs > 100 ? request.durationMs : 100 + Math.floor(random() * 400))
    )
    .replace(/<ID>/g, () => `A-${1000 + Math.floor(random() * 9000)}`)
}

/** 最近的 log（data-model 5.4），由新到舊，最多 limit 筆 */
export function buildSampleLogs(
  dataset: MetricsDataset,
  errorGroupId: string,
  from: Date,
  to: Date,
  limit = 5
): LogEntry[] {
  const group = groupById.get(errorGroupId)
  if (!group) return []
  const nodeId = locationNodeId(group)
  const service = nodeById.get(nodeId)?.service ?? ''
  const level = ERROR_KIND_META[group.kind].isError ? 'error' : 'warn'

  return requestsInRange(dataset, errorGroupId, from, to)
    .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
    .slice(0, limit)
    .map((request) => ({
      timestamp: request.occurredAt.toISOString(),
      requestId: requestId(request.seed),
      service,
      nodeId,
      level,
      statusCode: group.statusCode,
      errorCode: group.errorCode,
      kind: group.kind,
      message: rawMessage(group.message, request)
    }))
}

/** 錯誤來源那一段（呼叫失敗時是呼叫端那一段） */
function originSpan(spans: TraceSpan[]): TraceSpan {
  return spans.find((s) => s.isOrigin) ?? spans.find((s) => s.isError) ?? spans[0]
}

/**
 * 請求清單（data-model 5.5、rules.md 第 8 章）：
 * 最慢（由長到短）、最快（由短到長），同分時較晚的在前；依時間（由早到晚）用於匯出明細。
 */
export function listRequests(
  dataset: MetricsDataset,
  errorGroupId: string,
  order: RequestOrder,
  from: Date,
  to: Date,
  limit = Infinity
): RequestListItem[] {
  const group = groupById.get(errorGroupId)
  if (!group) return []
  // 耗時用整筆請求的總耗時（和瀑布圖的總耗時一致）
  const items: RequestListItem[] = requestsInRange(dataset, errorGroupId, from, to).map(
    (request) => {
      const spans = buildSpans(group, request)
      const origin = originSpan(spans)
      return {
        requestId: requestId(request.seed),
        errorGroupId,
        occurredAt: request.occurredAt.toISOString(),
        durationMs: spans[0].durationMs,
        entryStatusCode: spans[0].statusCode ?? 500,
        originDurationMs: origin.durationMs,
        statusCode: origin.statusCode,
        errorCode: origin.errorCode ?? group.errorCode,
        message: rawMessage(group.message, request)
      }
    }
  )
  const time = (r: RequestListItem) => Date.parse(r.occurredAt)
  items.sort((a, b) =>
    order === 'slowest'
      ? b.durationMs - a.durationMs || time(b) - time(a)
      : order === 'fastest'
        ? a.durationMs - b.durationMs || time(b) - time(a)
        : time(a) - time(b)
  )
  return items.slice(0, limit)
}

/** 以 request_id 取得那一筆的瀑布圖；範圍內找不到時為 null */
export function buildRequestTraceById(
  dataset: MetricsDataset,
  errorGroupId: string,
  id: string,
  from: Date,
  to: Date
): RequestTrace | null {
  const group = groupById.get(errorGroupId)
  const request = requestsInRange(dataset, errorGroupId, from, to).find(
    (r) => requestId(r.seed) === id
  )
  if (!group || !request) return null
  const spans = buildSpans(group, request)
  return {
    requestId: id,
    errorGroupId,
    pick: null,
    occurredAt: request.occurredAt.toISOString(),
    totalMs: spans[0].durationMs,
    spans
  }
}
