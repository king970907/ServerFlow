import type { ErrorCategory, ErrorGroup, ErrorKind, ErrorLocation, NodeMetricBucket } from '@/types'
import type { NodeTotals } from '@/utils/aggregate'

/** 核心測試用的小型資料：節點 id 直接用名稱，方便閱讀；不依賴 src/mocks */
export const ENTRIES = new Set(['checkout', 'products'])

export const node = (nodeId: string): ErrorLocation => ({ type: 'node', nodeId })
export const call = (callerId: string, calleeId: string): ErrorLocation => ({
  type: 'call',
  callerId,
  calleeId
})

export function group(
  id: string,
  location: ErrorLocation,
  path: string[],
  kind: ErrorKind = 'system',
  category: ErrorCategory = 'database'
): ErrorGroup {
  return {
    id,
    location,
    message: id,
    errorCode: 'TEST',
    statusCode: 504,
    kind,
    category,
    propagationPath: path.map((nodeId) => ({ nodeId, statusCode: 500, message: id }))
  }
}

export const totals = (requests: number, errors = 0): NodeTotals => ({
  requests,
  errors,
  errorRate: requests ? errors / requests : 0,
  p95Ms: null
})

export const metric = (
  nodeId: string,
  start: string,
  requests: number,
  errors: number
): NodeMetricBucket => ({
  nodeId,
  start,
  requests,
  errors,
  p95Ms: null
})
