import type { ErrorGroup, ServiceNode } from '@/types'
import type { NodeTotals } from './aggregate'
import { locationKey } from './propagation'

/** 畫布上的焦點（store 的 Selection 加上搜尋） */
export type ViewFocus =
  | { kind: 'none' }
  | { kind: 'error'; group: ErrorGroup; nodeId: string | null }
  | { kind: 'node'; nodeId: string }
  | { kind: 'region'; service: string }

/** 節點外觀（style.md「拓撲圖的外觀」） */
export type NodeLook = 'base' | 'idle' | 'origin' | 'affected'
export type EdgeLook = 'base' | 'path' | 'call'

export interface TopologyView {
  nodes: Map<string, { look: NodeLook; dim: boolean; selected: boolean }>
  edges: Map<string, { look: EdgeLook; dim: boolean }>
  regions: Map<string, { dim: boolean }>
  /** 泡泡的位置 key 是否變淡 */
  dimBubble: (key: string) => boolean
}

export const edgeId = (callerId: string, calleeId: string) => `${callerId}>${calleeId}`

function walk(start: string, next: (id: string) => string[]): Set<string> {
  const seen = new Set([start])
  const queue = [start]
  while (queue.length) {
    for (const id of next(queue.shift()!)) {
      if (seen.has(id)) continue
      seen.add(id)
      queue.push(id)
    }
  }
  return seen
}

/**
 * 依焦點算出每個節點、連線、區域的外觀（BDD Feature 1、4、7）。
 * - 選取錯誤：來源紅底、受影響紅框、路徑紅實線、呼叫失敗紅虛線，其他變淡
 * - 選取節點：整條鏈路（往上誰呼叫它、往下它呼叫誰）維持原樣，其他變淡
 * - 選取區域：區域內維持原樣，其他變淡
 */
export function buildTopologyView(
  nodes: ServiceNode[],
  nodeTotals: Map<string, NodeTotals>,
  focus: ViewFocus
): TopologyView {
  const edges: Array<[string, string]> = nodes.flatMap((n) =>
    n.parents.map((p) => [p, n.id] as [string, string])
  )
  const view: TopologyView = {
    nodes: new Map(),
    edges: new Map(),
    regions: new Map(),
    dimBubble: () => false
  }

  for (const node of nodes) {
    const idle = (nodeTotals.get(node.id)?.requests ?? 0) === 0
    view.nodes.set(node.id, { look: idle ? 'idle' : 'base', dim: false, selected: false })
  }
  for (const [a, b] of edges) view.edges.set(edgeId(a, b), { look: 'base', dim: false })
  for (const service of new Set(nodes.map((n) => n.service)))
    view.regions.set(service, { dim: false })

  const keep = (
    keepNodes: Set<string>,
    keepEdges: Set<string>,
    keepBubble: (key: string) => boolean
  ) => {
    for (const [id, state] of view.nodes) state.dim = !keepNodes.has(id)
    for (const [id, state] of view.edges) state.dim = !keepEdges.has(id)
    for (const [service, state] of view.regions)
      state.dim = !nodes.some((n) => n.service === service && keepNodes.has(n.id))
    view.dimBubble = (key) => !keepBubble(key)
  }

  if (focus.kind === 'error') {
    const { group } = focus
    const path = group.propagationPath.map((s) => s.nodeId)
    const keepEdges = new Set<string>()
    path.forEach((id) => (view.nodes.get(id)!.look = 'affected'))
    if (group.location.type === 'node') view.nodes.get(path[0])!.look = 'origin'
    for (let i = 0; i < path.length - 1; i++) {
      const id = edgeId(path[i + 1], path[i])
      keepEdges.add(id)
      view.edges.get(id)!.look = 'path'
    }
    if (group.location.type === 'call') {
      const id = locationKey(group.location)
      keepEdges.add(id)
      view.edges.get(id)!.look = 'call'
    }
    const bubbleKey = locationKey(group.location)
    keep(new Set(path), keepEdges, (key) => key === bubbleKey)
    if (focus.nodeId) view.nodes.get(focus.nodeId)!.selected = true
  }

  if (focus.kind === 'node') {
    const down = walk(focus.nodeId, (id) => edges.filter(([a]) => a === id).map(([, b]) => b))
    const up = walk(focus.nodeId, (id) => edges.filter(([, b]) => b === id).map(([a]) => a))
    const keepNodes = new Set([...down, ...up])
    const keepEdges = new Set(
      edges
        .filter(([a, b]) => (down.has(a) && down.has(b)) || (up.has(a) && up.has(b)))
        .map(([a, b]) => edgeId(a, b))
    )
    keep(keepNodes, keepEdges, (key) =>
      key.includes('>') ? keepEdges.has(key) : keepNodes.has(key)
    )
    view.nodes.get(focus.nodeId)!.selected = true
  }

  if (focus.kind === 'region') {
    const keepNodes = new Set(nodes.filter((n) => n.service === focus.service).map((n) => n.id))
    const keepEdges = new Set(
      edges.filter(([a, b]) => keepNodes.has(a) && keepNodes.has(b)).map(([a, b]) => edgeId(a, b))
    )
    keep(keepNodes, keepEdges, (key) =>
      key.includes('>') ? keepEdges.has(key) : keepNodes.has(key)
    )
  }

  return view
}
