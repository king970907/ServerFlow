import dagre from '@dagrejs/dagre'
import type { Topology } from '@/types'

export const NODE_WIDTH = 168
export const NODE_HEIGHT = 40
/** 服務區域的內距；上方多留標題的空間 */
const REGION_PADDING = 20
const REGION_TITLE = 24

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface FlowLayout {
  /** 節點左上角的位置 */
  nodes: Map<string, { x: number; y: number }>
  /** 服務區域的範圍 */
  regions: Map<string, Box>
}

/**
 * 由上往下排版（BDD Feature 1：呼叫端在上、被呼叫端在下），節點放在所屬服務的區域內。
 * 用 dagre 的 compound graph：服務是群組，節點是群組的子節點。
 */
export function layoutTopology(topology: Topology): FlowLayout {
  const graph = new dagre.graphlib.Graph({ compound: true })
  graph.setGraph({ rankdir: 'TB', nodesep: 36, ranksep: 70, marginx: 20, marginy: 20 })
  graph.setDefaultEdgeLabel(() => ({}))

  for (const service of topology.services) graph.setNode(`service:${service.name}`, {})
  for (const node of topology.nodes) {
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT })
    graph.setParent(node.id, `service:${node.service}`)
  }
  for (const node of topology.nodes)
    for (const parent of node.parents) graph.setEdge(parent, node.id)

  dagre.layout(graph)

  const nodes = new Map<string, { x: number; y: number }>()
  for (const node of topology.nodes) {
    const { x, y } = graph.node(node.id)
    nodes.set(node.id, { x: x - NODE_WIDTH / 2, y: y - NODE_HEIGHT / 2 })
  }

  // 區域依子節點的範圍計算，比 dagre 的 cluster 大小更好控制內距
  const regions = new Map<string, Box>()
  for (const service of topology.services) {
    const members = topology.nodes
      .filter((n) => n.service === service.name)
      .map((n) => nodes.get(n.id)!)
    if (members.length === 0) continue
    const left = Math.min(...members.map((p) => p.x)) - REGION_PADDING
    const top = Math.min(...members.map((p) => p.y)) - REGION_PADDING - REGION_TITLE
    const right = Math.max(...members.map((p) => p.x + NODE_WIDTH)) + REGION_PADDING
    const bottom = Math.max(...members.map((p) => p.y + NODE_HEIGHT)) + REGION_PADDING
    regions.set(service.name, { x: left, y: top, width: right - left, height: bottom - top })
  }
  return { nodes, regions }
}
