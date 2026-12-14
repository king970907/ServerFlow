<script setup lang="ts">
import { VueFlow, useVueFlow, type Edge, type Node } from '@vue-flow/core'
import { onKeyStroke } from '@vueuse/core'
import { nextTick, watch } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import { layoutTopology } from '@/utils/flowLayout'
import { edgeId } from '@/utils/topologyView'
import FlowCallEdge from './FlowCallEdge.vue'
import FlowRegion from './FlowRegion.vue'
import FlowServiceNode from './FlowServiceNode.vue'

const store = useMonitorStore()
const layout = layoutTopology(store.topology)

const regionNodes: Node[] = [...layout.regions].map(([service, box]) => ({
  id: `region:${service}`,
  type: 'region',
  position: { x: box.x, y: box.y },
  data: { service, width: box.width, height: box.height },
  draggable: false,
  selectable: false,
  focusable: false,
  zIndex: -1
}))

const serviceNodes: Node[] = store.topology.nodes.map((node) => ({
  id: node.id,
  type: 'service',
  position: layout.nodes.get(node.id)!,
  data: { node },
  draggable: false,
  selectable: false,
  focusable: false
}))

const edges: Edge[] = store.topology.nodes.flatMap((node) =>
  node.parents.map((parent) => ({
    id: edgeId(parent, node.id),
    source: parent,
    target: node.id,
    type: 'call',
    selectable: false,
    focusable: false
  }))
)

const { dimensions, onPaneReady, setViewport } = useVueFlow()

const NODE_W = 168
const NODE_H = 40
const PANEL_SPACE = 460

type Rect = { x: number; y: number; width: number; height: number }

function rectOf(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y
  }
}

/** 整張圖的範圍（所有服務區域） */
const bounds = rectOf([...layout.regions.values()])

/** 讓範圍完整顯示，左邊讓出概況面板的寬度；直接算出縮放與位置，不受動畫影響 */
function fitLeavingPanel(rect: Rect, maxZoom = 1.4, duration = 0) {
  const { width, height } = dimensions.value
  const usable = Math.max(width - PANEL_SPACE, width * 0.5)
  const margin = 1.25
  const zoom = Math.min(maxZoom, usable / (rect.width * margin), height / (rect.height * margin))
  const left = width - usable
  return setViewport(
    {
      x: left + usable / 2 - (rect.x + rect.width / 2) * zoom,
      y: height / 2 - (rect.y + rect.height / 2) * zoom,
      zoom
    },
    { duration }
  )
}

/** 置中並完整顯示（BDD Feature 1、7） */
const centerAll = () => fitLeavingPanel(bounds)

/** 等畫布有尺寸了再置中（資料載入後才建立畫布，第一個畫面時尺寸可能還是 0） */
function centerWhenSized(tries = 30) {
  if (dimensions.value.width > 0 || tries === 0) return void centerAll()
  requestAnimationFrame(() => centerWhenSized(tries - 1))
}
onPaneReady(() => centerWhenSized())
watch(
  () => store.centerSeq,
  () => fitLeavingPanel(bounds, 1.4, 300)
)

/** 選取錯誤、點錯誤來源清單時，畫布移到相關的節點（BDD Feature 4、5） */
watch(
  () => store.panTarget,
  async (target) => {
    if (!target) return
    await nextTick()
    const rects = target.nodeIds.map((id) => ({
      ...layout.nodes.get(id)!,
      width: NODE_W,
      height: NODE_H
    }))
    // 等右側邊欄展開、畫布寬度改變後再移動
    setTimeout(() => fitLeavingPanel(rectOf(rects), 1.1, 400), 450)
  }
)

function onNodeClick({ node }: { node: Node }) {
  if (node.type === 'service') store.selectNode(node.id)
}

/** 點畫布空白處：有開啟彈窗時先關彈窗，否則清除選取（BDD Feature 3、4） */
function onPaneClick() {
  if (store.openBubbleKey) store.openBubble(null)
  else store.clearSelection()
}

onKeyStroke('Escape', () => store.clearSelection())

defineExpose({ centerAll })
</script>

<template>
  <VueFlow
    :nodes="[...regionNodes, ...serviceNodes]"
    :edges="edges"
    :nodes-connectable="false"
    :elements-selectable="false"
    :zoom-on-double-click="false"
    :min-zoom="0.3"
    :max-zoom="2"
    class="h-full w-full"
    @node-click="onNodeClick"
    @pane-click="onPaneClick"
  >
    <template #node-service="props">
      <FlowServiceNode :data="props.data" />
    </template>
    <template #node-region="props">
      <FlowRegion :data="props.data" />
    </template>
    <template #edge-call="props">
      <FlowCallEdge v-bind="props" />
    </template>
  </VueFlow>
</template>
