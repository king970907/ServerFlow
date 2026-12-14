import type { ErrorGroup, ErrorLocation, ServiceNode } from '@/types'

/** 錯誤來源位置的識別字串：節點為 nodeId，呼叫為「呼叫端>被呼叫端」 */
export function locationKey(location: ErrorLocation): string {
  return location.type === 'node' ? location.nodeId : `${location.callerId}>${location.calleeId}`
}

/** 錯誤來源節點（rules.md 6.3）：位置為呼叫時沒有來源節點，來源是那次呼叫 */
export function originNodeId(group: ErrorGroup): string | null {
  return group.location.type === 'node' ? group.propagationPath[0].nodeId : null
}

/**
 * 受影響節點（rules.md 6.3）。
 * - 位置為節點：propagationPath[1..]
 * - 位置為呼叫：propagationPath 全部（從呼叫端開始）；被呼叫端沒有回應，不在路徑上
 */
export function affectedNodeIds(group: ErrorGroup): string[] {
  const ids = group.propagationPath.map((step) => step.nodeId)
  return group.location.type === 'node' ? ids.slice(1) : ids
}

/** 入口節點：parents 為 [] 的節點 */
export function entryNodeIds(nodes: ServiceNode[]): Set<string> {
  return new Set(nodes.filter((node) => node.parents.length === 0).map((node) => node.id))
}

/** 錯誤是否傳到入口（使用者真的看到錯誤） */
export function reachesEntry(group: ErrorGroup, entries: Set<string>): boolean {
  return entries.has(group.propagationPath.at(-1)!.nodeId)
}

/** 錯誤類型的影響的請求數（rules.md 6.5）：傳到入口時 = 次數，否則為 0 */
export function impactedRequests(group: ErrorGroup, count: number, entries: Set<string>): number {
  return reachesEntry(group, entries) ? count : 0
}
