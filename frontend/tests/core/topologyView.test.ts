import { describe, expect, it } from 'vitest'
import type { ServiceNode } from '@/types'
import { buildTopologyView } from '@/utils/topologyView'
import { call, group, node, totals } from './fixtures'

const n = (id: string, service: string, parents: string[] = []): ServiceNode => ({
  id,
  service,
  parents,
  label: id,
  kind: 'api'
})
const NODES = [
  n('checkout', 'gateway'),
  n('products', 'gateway'),
  n('create', 'order', ['checkout']),
  n('charge', 'payment', ['create']),
  n('paydb', 'payment', ['charge']),
  n('list', 'inventory', ['products'])
]
const ALL = new Map(NODES.map((x) => [x.id, totals(100)]))

describe('拓撲圖的外觀', () => {
  it('節點錯誤：來源紅底、受影響紅框、路徑實線，其他變淡', () => {
    const view = buildTopologyView(NODES, ALL, {
      kind: 'error',
      group: group('pay', node('paydb'), ['paydb', 'charge', 'create', 'checkout']),
      nodeId: null
    })
    expect(view.nodes.get('paydb')!.look).toBe('origin')
    expect(view.nodes.get('charge')!.look).toBe('affected')
    expect(view.edges.get('charge>paydb')!.look).toBe('path')
    expect(view.nodes.get('list')!.dim).toBe(true)
    expect(view.regions.get('inventory')!.dim).toBe(true)
  })

  it('呼叫失敗：連線虛線、呼叫端受影響、被呼叫端變淡、沒有來源節點', () => {
    const view = buildTopologyView(NODES, ALL, {
      kind: 'error',
      group: group('c', call('create', 'charge'), ['create', 'checkout'], 'network'),
      nodeId: null
    })
    expect(view.edges.get('create>charge')!.look).toBe('call')
    expect(view.nodes.get('create')!.look).toBe('affected')
    expect(view.nodes.get('charge')!.dim).toBe(true)
    expect([...view.nodes.values()].some((s) => s.look === 'origin')).toBe(false)
  })

  it('點節點：整條鏈路維持原樣、有選取框，其他變淡', () => {
    const view = buildTopologyView(NODES, ALL, { kind: 'node', nodeId: 'charge' })
    expect(['checkout', 'create', 'charge', 'paydb'].every((id) => !view.nodes.get(id)!.dim)).toBe(
      true
    )
    expect(view.nodes.get('products')!.dim).toBe(true)
    expect(view.nodes.get('charge')!.selected).toBe(true)
  })

  it('沒有流量的節點為 idle', () => {
    const view = buildTopologyView(NODES, new Map([['checkout', totals(10)]]), { kind: 'none' })
    expect(view.nodes.get('list')!.look).toBe('idle')
    expect(view.nodes.get('checkout')!.look).toBe('base')
  })
})
